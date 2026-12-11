import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import {
  describe as describeConnector,
  HubRefusedError,
  MemorySitePace,
  type Json,
  type RunItem,
} from '@app/plugin-sdk';
import { FakeHub, type RunRecord } from '@app/plugin-sdk/testing';
import type { WebsiteConfig } from './website.config.js';
import { WebsiteConnector } from './website.connector.js';
import { FakeSite, page, sitemap, SITE, TEXT } from './website.fakes.js';

// every page starts a worker thread, seconds each on a busy CI runner
vi.setConfig({ testTimeout: 30_000 });

const site = new FakeSite().listen();
const DAY = 86_400_000;
const today = () => Math.floor(Date.now() / DAY);
// what a page is called to the hub: the site's host and its pathname
const k = (path: string) => `faculty.example.edu${path}`;
const SECTION = k('/sitemap.xml#section');

let hub: FakeHub;
let id: string;
let warn: MockInstance;

// the section of the site as a connection of a group the person is in
const open = (
  settings: Record<string, Json> = {},
  state: Json | null = null,
) => {
  id = hub.connect({
    connector: 'website',
    kind: 'section',
    owner: { group: 'ftn' },
    settings: {
      url: SITE,
      name: 'Courses',
      sitemap: '/sitemap.xml',
      ...settings,
    },
    state,
  });
};

beforeEach(() => {
  hub = new FakeHub()
    .connector('website', { topType: 'course' })
    .user('a')
    .group('ftn', ['a']);
  open();
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// the clock moves on, nothing else
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
};

const connector = (
  config: Partial<WebsiteConfig> = {},
  pace = new MemorySitePace(),
) =>
  new WebsiteConnector(
    {
      userAgent: 'course-sync',
      delayMs: 0,
      maxRequests: 900,
      maxMs: 45 * 60_000,
      ...config,
    },
    pace,
  );
const run = (config: Partial<WebsiteConfig> = {}, signal?: AbortSignal) =>
  hub.sync(connector(config), id, { signal });

interface Pages {
  pages: Record<string, Record<string, unknown>>;
}
const state = () => hub.connection(id).state as unknown as Pages;
const keys = () =>
  hub
    .links(id)
    .map((l) => l.key)
    .sort();
const thing = (path: string) => hub.links(id).find((l) => l.key === k(path));
const sentOf = (record: RunRecord, path: string): RunItem | undefined =>
  record.items.find((i) => i.key === k(path));
// a page the site serves, listed or not
const serve = (path: string, main = TEXT, title?: string) =>
  site.set(path, page(main, title));
const listed = (...pages: (string | [string, string])[]) =>
  site.set('/sitemap.xml', sitemap(...pages));
const pagesAsked = () => site.asked.filter((p) => p.startsWith('/p'));
const files = { files: true };
const doc = (path: string, text = 'file') => `<a href="${path}">${text}</a>`;

describe('WebsiteConnector', () => {
  describe('configure', () => {
    const answers = {
      url: 'faculty.example.edu/news',
      name: 'Courses',
      sitemap: '/sitemap.xml',
      files: true,
    };

    it('settles the settings of a section, named by its name, once for a site and sitemap', async () => {
      const answer = await connector().configure({
        kind: 'section',
        step: '',
        answers,
        owner: 'group',
      });
      expect(answer).toEqual({
        done: {
          settings: {
            url: SITE,
            name: 'Courses',
            sitemap: '/sitemap.xml',
            content: 'main',
            kind: 'page',
            files: true,
          },
          secrets: {},
          label: 'Courses',
          identity: `${SITE}/sitemap.xml`,
        },
      });
    });

    it('names two sections of one sitemap that differ in their patterns as two', async () => {
      const identity = async (rest: Record<string, unknown>) =>
        (
          (await connector().configure({
            kind: 'section',
            step: '',
            answers: { ...answers, ...rest },
            owner: 'group',
          })) as { done: { identity: string } }
        ).done.identity;
      const programs = await identity({ include: '^/[a-z]' });
      const news = await identity({ exclude: '^/izvestaj-' });
      expect(new Set([programs, news, await identity({})]).size).toBe(3);
      expect(programs).toBe(await identity({ include: '^/[a-z]' }));
    });

    it('refuses what is no section as plain text', async () => {
      const answer = await connector().configure({
        kind: 'section',
        step: '',
        answers: { ...answers, sitemap: '//elsewhere.example.org/x' },
        owner: 'group',
      });
      expect(answer).toEqual({ error: expect.stringContaining('sitemap') });
    });

    it('describes one kind of connection, a group’s section', () => {
      const { kinds, topType } = describeConnector(connector());
      expect(topType).toBe('course');
      expect(kinds.map((kind) => [kind.id, kind.multiple])).toEqual([
        ['section', true],
      ]);
    });
  });

  describe('catalog and requests', () => {
    it('sends the section as a course, every run, its pages under it, and asks as the agent says', async () => {
      listed('/p/a');
      serve('/p/a');
      const first = await run({ userAgent: 'reader' });
      const second = await run({ userAgent: 'reader' });

      for (const record of [first, second])
        expect(record.items[0]).toEqual({
          key: SECTION,
          type: 'course',
          title: 'Courses',
          url: SITE,
        });
      expect(thing('/p/a')).toMatchObject({
        type: 'page',
        parent: SECTION,
        title: 'A page',
      });
      expect([...site.agents]).toEqual(['reader']);
      expect(site.asked).toEqual([
        '/robots.txt',
        '/sitemap.xml',
        '/p/a',
        '/robots.txt',
        '/sitemap.xml',
      ]);
    });

    it('reads the sitemap: entities, duplicates, other origins, include and exclude', async () => {
      open({ include: '^/p/', exclude: '/old/' });
      site.set(
        '/sitemap.xml',
        sitemap(
          '/p/a',
          ['/p/a?x=1&amp;y=2', '2026-01-01'],
          '/p/a',
          'https://elsewhere.example.org/p/x',
          'http://faculty.example.edu/p/http',
          '/p/b%20c',
          '/p/old/d',
          '/q/e',
        ),
      );
      for (const p of ['/p/a', '/p/b%20c', '/p/old/d', '/q/e']) serve(p);
      await run();

      expect(pagesAsked().sort()).toEqual(['/p/a', '/p/b%20c']);
      expect(keys()).toEqual([
        k('/p/a'),
        k('/p/b%20c'),
        // a section with patterns is its own course
        expect.stringMatching(
          /^faculty\.example\.edu\/sitemap\.xml\?\w+#section$/,
        ),
      ]);
      expect(site.elsewhere).toEqual([]);
    });

    it('decodes entities in locations and lastmods', async () => {
      site.set(
        '/sitemap.xml',
        '<urlset><url><loc>https://faculty.example.edu/p/a?x=1&amp;y=2</loc><lastmod>2026-01-01&amp;</lastmod></url></urlset>',
      );
      serve('/p/a');
      const record = await run();

      expect(sentOf(record, '/p/a')?.url).toBe(`${SITE}/p/a?x=1&y=2`);
      expect(state().pages['/p/a']).toMatchObject({ m: '2026-01-01&' });
    });

    it('keeps one thing of a page two sections list, each section its own link', async () => {
      listed('/p/a');
      serve('/p/a');
      await run();
      const first = id;
      open({ name: 'News', sitemap: '/news.xml' });
      site.set('/news.xml', sitemap('/p/a', '/p/n'));
      serve('/p/n');
      await run();

      expect(hub.links(first).map((l) => l.key)).toContain(k('/p/a'));
      expect(
        hub
          .links(id)
          .map((l) => l.key)
          .sort(),
      ).toEqual([k('/news.xml#section'), k('/p/a'), k('/p/n')]);
      // one view of the page, whichever section shows it
      expect(hub.view('a').filter((t) => t.key === k('/p/a'))).toHaveLength(1);
    });
  });

  describe('robots.txt', () => {
    beforeEach(() => {
      listed('/p/a', '/p/private/b');
      serve('/p/a');
      serve('/p/private/b');
    });

    it('leaves a disallowed page alone', async () => {
      site.set('/robots.txt', 'User-agent: *\nDisallow: /p/private/');
      await run();

      expect(keys()).toEqual([k('/p/a'), SECTION]);
      expect(pagesAsked()).toEqual(['/p/a']);
    });

    it('ends the run on any other failure, as the source down, access kept', async () => {
      await run();
      site.set('/robots.txt', 500);
      site.asked = [];
      const record = await run();

      expect(site.asked).toEqual(['/robots.txt']);
      expect(record.status).toBe('partial');
      expect(record.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'down' }),
      ]);
      expect(record.items).toEqual([]);
      expect(keys()).toHaveLength(3);
    });
  });

  describe('which pages are due', () => {
    it('reads the pages it has not, then the longest since read, then by path', async () => {
      listed('/p/c', '/p/b', '/p/a', '/p/d');
      for (const p of ['/p/a', '/p/b', '/p/c', '/p/d']) serve(p);
      const day = today();
      open(
        { revisitDays: 1 },
        {
          v: 1,
          pages: {
            '/p/a': { m: null, d: day - 1 },
            '/p/b': { m: null, d: day - 5 },
          },
        },
      );
      await run();

      expect(pagesAsked()).toEqual(['/p/c', '/p/d', '/p/b', '/p/a']);
    });

    it('reads a page again when its lastmod changed, and not when it did not', async () => {
      listed(['/p/a', '2026-01-01'], ['/p/b', '2026-01-01'], '/p/c');
      for (const p of ['/p/a', '/p/b', '/p/c']) serve(p);
      await run();
      expect(pagesAsked()).toHaveLength(3);

      site.asked = [];
      listed(['/p/a', '2026-02-02'], ['/p/b', '2026-01-01'], '/p/c');
      const second = await run();
      expect(pagesAsked()).toEqual(['/p/a']);
      expect(second.items.map((i) => i.key)).toEqual([SECTION, k('/p/a')]);
      expect(keys()).toHaveLength(4);
    });

    it('reads a page again after revisitDays, whatever its lastmod, and ignores a changing one', async () => {
      open({ revisitDays: 3 });
      listed(['/p/a', '2026-01-01'], ['/p/b', '2026-01-01']);
      serve('/p/a');
      serve('/p/b');
      await run();
      expect(pagesAsked()).toHaveLength(2);

      // a lastmod that changes every day: nothing is due for it
      site.asked = [];
      listed(['/p/a', '2026-03-03'], ['/p/b', '2026-03-03']);
      await run();
      expect(pagesAsked()).toEqual([]);

      later(3 * DAY);
      await run();
      expect(pagesAsked().sort()).toEqual(['/p/a', '/p/b']);
    });

    it('sends no date for a page when revisitDays is set, else its lastmod', async () => {
      listed(['/p/a', '2026-01-01T10:00:00Z']);
      serve('/p/a');
      const dated = await run();
      expect(sentOf(dated, '/p/a')?.publishedAt).toEqual(
        new Date('2026-01-01T10:00:00Z'),
      );

      open({ revisitDays: 2 });
      const revisited = await run();
      expect(sentOf(revisited, '/p/a')?.publishedAt).toBeUndefined();
    });

    it('sends no date for a lastmod that is none', async () => {
      listed(['/p/a', 'last tuesday']);
      serve('/p/a');
      const record = await run();
      expect(sentOf(record, '/p/a')?.publishedAt).toBeUndefined();
    });

    it('says the rest is unchanged when it walked the sitemap, so what it did not read is confirmed', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      await run();
      const first = hub.connection(id).epoch;
      await run();
      expect(hub.connection(id).epoch).toBe(first + 1);
      expect(keys()).toHaveLength(3);
    });
  });

  describe('request budget and signal', () => {
    it("asks the site the delay apart across its sections' runs at once, through the pace given", async () => {
      site.set('/a.xml', sitemap('/p/a1', '/p/a2'));
      site.set('/b.xml', sitemap('/p/b1', '/p/b2'));
      for (const p of ['/p/a1', '/p/a2', '/p/b1', '/p/b2']) serve(p);
      open({ name: 'A', sitemap: '/a.xml' });
      const a = id;
      open({ name: 'B', sitemap: '/b.xml' });
      const b = id;
      // the hub's, one for every run; when each turn it hands out starts,
      // as the pace has it, not as a request reached the site: under load
      // that comes late by however long the client took to send it
      const turns: { host: string; at: number }[] = [];
      const pace = new (class extends MemorySitePace {
        override async take(host: string, gapMs: number) {
          // the clock the pace reads, read once
          const now = Date.now();
          const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
          const taken = super.take(host, gapMs);
          clock.mockRestore();
          const wait = await taken;
          turns.push({ host, at: now + wait });
          return wait;
        }
      })();
      const config = { delayMs: 100 };

      const records = await Promise.all(
        [a, b].map((connection) =>
          hub.sync(connector(config, pace), connection),
        ),
      );

      expect(records.map((r) => r.status)).toEqual(['succeeded', 'succeeded']);
      expect(site.asked).toHaveLength(8);
      // a turn for each request, both runs' at the one host
      expect(turns).toHaveLength(8);
      expect(new Set(turns.map(({ host }) => host))).toEqual(
        new Set([new URL(SITE).host]),
      );
      const at = turns.map(({ at }) => at).sort((x, y) => x - y);
      for (const [i, time] of at.slice(1).entries())
        expect(time - at[i]).toBeGreaterThanOrEqual(100);
    });

    it('stops at the budget as a partial run, state saved, and the next goes on from it', async () => {
      listed('/p/a', '/p/b', '/p/c');
      for (const p of ['/p/a', '/p/b', '/p/c']) serve(p);
      const config = { maxRequests: 4 };
      const first = await run(config);

      expect(first.status).toBe('partial');
      expect(site.asked).toEqual([
        '/robots.txt',
        '/sitemap.xml',
        '/p/a',
        '/p/b',
      ]);
      expect(Object.keys(state().pages)).toEqual(['/p/a', '/p/b']);

      site.asked = [];
      const second = await run(config);
      expect(site.asked).toEqual(['/robots.txt', '/sitemap.xml', '/p/c']);
      expect(second.status).toBe('succeeded');
      expect(keys()).toEqual([k('/p/a'), k('/p/b'), k('/p/c'), SECTION]);
    });

    it('ends by itself past its time, partial and with its state saved', async () => {
      listed('/p/a', '/p/b', '/p/c');
      for (const p of ['/p/a', '/p/b', '/p/c']) serve(p);
      // each page takes the run's whole time
      site.onAsk = (path) => {
        if (path.startsWith('/p/')) later(10_000);
      };
      const first = await run({ maxMs: 5_000 });

      expect(first.status).toBe('partial');
      expect(pagesAsked()).toEqual(['/p/a']);
      expect(Object.keys(state().pages)).toEqual(['/p/a']);
      expect(first.completes).toEqual([]);
    });

    it('stops on the signal', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      const control = new AbortController();
      site.onAsk = (path) => {
        if (path === '/p/a') control.abort(new Error('the hub lets go'));
      };

      await expect(run({}, control.signal)).rejects.toThrow('the hub lets go');
      expect(pagesAsked()).toEqual(['/p/a']);
    });
  });

  describe('the page', () => {
    beforeEach(() => listed('/p/a'));

    it('has the title up to the first separator, or its pathname', async () => {
      const titles: [string, string][] = [
        ['Algorithms – Faculty', 'Algorithms'],
        ['Databases | Faculty – News', 'Databases'],
        ['  Plain  ', 'Plain'],
        // a template's empty name
        [' | Faculty', '/p/a'],
        [' – Faculty', '/p/a'],
        ['', '/p/a'],
      ];
      for (const [title, expected] of titles) {
        serve('/p/a', TEXT, title);
        open();
        expect(sentOf(await run(), '/p/a')?.title).toBe(expected);
      }
      site.set('/p/a', `<main>${TEXT}</main>`);
      open();
      expect(sentOf(await run(), '/p/a')?.title).toBe('/p/a');
    });

    it('is sent as the section’s kind, under the section, with its url and text', async () => {
      open({ kind: 'notice' });
      serve('/p/a');
      const record = await run();
      expect(sentOf(record, '/p/a')).toEqual({
        key: k('/p/a'),
        parent: SECTION,
        type: 'notice',
        title: 'A page',
        url: `${SITE}/p/a`,
        text: TEXT,
      });
    });

    it('is marked read and nothing sent when the content is not there', async () => {
      site.set('/p/a', '<html><body><div>x</div></body></html>');
      const record = await run();

      expect(record.items.map((i) => i.key)).toEqual([SECTION]);
      expect(warn).toHaveBeenCalled();
      expect(state().pages['/p/a']).toMatchObject({ d: today() });
      site.asked = [];
      await run();
      expect(pagesAsked()).toEqual([]);
    });

    it('reads the content where the section says', async () => {
      open({ content: 'article.body' });
      site.set(
        '/p/a',
        `<main>other</main><article class="body"><p>${TEXT}</p></article>`,
      );
      expect(sentOf(await run(), '/p/a')?.text).toBe(`<p>${TEXT}</p>`);
    });

    it('with too little text and no document is not sent', async () => {
      serve('/p/a', '<p>too short</p>');
      const record = await run();

      expect(record.items.map((i) => i.key)).toEqual([SECTION]);
      expect(state().pages['/p/a']).not.toHaveProperty('k');
    });

    it('with too little text, but sent before, stays until a later day agrees, then is removed and left out of the next run', async () => {
      serve('/p/a');
      await run();
      expect(thing('/p/a')).toBeDefined();

      listed(['/p/a', '2026-05-05']);
      serve('/p/a', '<p>short</p>');
      await run();
      expect(thing('/p/a')).toBeDefined();
      expect(state().pages['/p/a']).toMatchObject({
        b: 1,
        a: today(),
        k: true,
      });

      // not asked again the same day
      site.asked = [];
      await run();
      expect(pagesAsked()).toEqual([]);

      later(DAY);
      await run();
      expect(thing('/p/a')).toBeUndefined();
      expect(state().pages['/p/a']).not.toHaveProperty('k');

      site.asked = [];
      later(DAY);
      await run();
      expect(pagesAsked()).toEqual([]);
    });

    it('with its content gone, but sent before, stays until a later day agrees', async () => {
      serve('/p/a');
      await run();
      listed(['/p/a', '2026-05-05']);
      site.set('/p/a', '<html><body><p>no main</p></body></html>');
      await run();
      expect(thing('/p/a')).toBeDefined();
      expect(state().pages['/p/a']).toMatchObject({ b: 1, k: true });

      later(DAY);
      await run();
      expect(thing('/p/a')).toBeUndefined();
    });

    it('five wrong-looking pages in a row stop the run, told as the source down', async () => {
      const paths = Array.from({ length: 8 }, (_, i) => `/p/${i}`);
      listed(...paths);
      for (const p of paths) serve(p);
      await run();

      listed(...paths.map((p) => [p, '2'] as [string, string]));
      for (const p of paths)
        site.set(p, '<html><body><p>no main</p></body></html>');
      site.asked = [];
      const record = await run();

      expect(pagesAsked()).toHaveLength(5);
      expect(keys()).toHaveLength(9);
      expect(record.status).toBe('partial');
      expect(record.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'down' }),
      ]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('5 pages looked wrong'),
      );
    });

    it('is a failed page when the site answers as another page', async () => {
      serve('/p/a');
      await run();
      listed(['/p/a', '2']);
      site.set('/p/a', { status: 302, headers: { location: '/login' } });
      serve('/login', '<p>Please sign in, with a long enough message.</p>');
      const record = await run();

      expect(thing('/p/a')).toBeDefined();
      expect(sentOf(record, '/p/a')).toBeUndefined();
      expect(state().pages['/p/a']).toMatchObject({ a: today() });
    });

    it('is read when the site adds or drops a trailing slash', async () => {
      listed('/p/a/');
      site.set('/p/a/', { status: 301, headers: { location: '/p/a' } });
      serve('/p/a');
      await run();
      expect(thing('/p/a/')).toBeDefined();
    });

    it('is a failed page when it can not be parsed in time', async () => {
      open({ ...files, skipFiles: '^(a+)+$' });
      listed('/p/a', '/p/b');
      serve('/p/a', `<p>${TEXT}</p><a href="/d/x.pdf">${'a'.repeat(40)}!</a>`);
      serve('/p/b');
      // the section's skipFiles pattern never ends on that link text
      const real = AbortSignal.timeout.bind(AbortSignal);
      let cut = false;
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        if (ms !== 20_000 || cut) return real(ms);
        cut = true;
        return real(300);
      });
      await run();

      expect(keys()).toEqual([k('/p/b'), SECTION]);
      expect(state().pages['/p/a']).toMatchObject({ a: today(), d: 0 });
    });

    it('is a failed page when the hub refuses it, and the run goes on', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      const port = hub.port.bind(hub);
      vi.spyOn(hub, 'port').mockImplementation((token) => {
        const real = port(token);
        const upsert = real.upsert.bind(real);
        real.upsert = async (items) => {
          if (items.some((i) => i.key === k('/p/a')))
            throw new HubRefusedError('INVALID_ITEM', 'bad');
          return upsert(items);
        };
        return real;
      });
      await run();

      expect(keys()).toEqual([k('/p/b'), SECTION]);
      expect(state().pages['/p/a']).toMatchObject({ a: today() });
    });
  });

  describe('documents', () => {
    beforeEach(() => {
      open(files);
      listed('/p/a');
      site.set('/d/one.pdf', 'ONE');
      site.set('/d/two.docx', 'TWO');
    });
    const bytes = (path: string) => hub.bytes('a', k(path))?.toString();

    it('are the same-origin .pdf and .docx links, with their content, once each, under their page', async () => {
      serve(
        '/p/a',
        `<p>${TEXT}</p>${doc('/d/one.pdf')}${doc('/d/one.pdf#again')}${doc('/d/two.DOCX')}
         ${doc('/d/three.zip')}${doc('https://elsewhere.example.org/x.pdf')}${doc('/d/Report%20One.pdf')}`,
      );
      site.set('/d/Report%20One.pdf', 'REPORT');
      site.set('/d/two.DOCX', 'TWO');
      const record = await run();

      expect(keys().filter((key) => key.includes('/d/'))).toEqual([
        k('/d/Report%20One.pdf'),
        k('/d/one.pdf'),
        k('/d/two.DOCX'),
      ]);
      expect(sentOf(record, '/d/one.pdf')).toMatchObject({
        parent: k('/p/a'),
        type: 'file',
        title: 'one.pdf',
        url: `${SITE}/d/one.pdf`,
        mime: 'application/pdf',
      });
      expect(sentOf(record, '/d/Report%20One.pdf')?.title).toBe(
        'Report One.pdf',
      );
      expect(sentOf(record, '/d/two.DOCX')?.mime).toContain('wordprocessingml');
      expect(bytes('/d/one.pdf')).toBe('ONE');
      expect(record.blobs).toHaveLength(3);
      expect(site.asked.filter((p) => p === '/d/one.pdf')).toHaveLength(1);
      expect(site.elsewhere).toEqual([]);
    });

    it('are named by the address and the date the site gives them, so they are read once', async () => {
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      site.set('/d/one.pdf', {
        body: 'ONE',
        headers: { 'last-modified': 'Thu, 01 Jan 2026 10:00:00 GMT' },
      });
      const first = await run();
      expect(sentOf(first, '/d/one.pdf')).toMatchObject({
        contentId: `${SITE}/d/one.pdf@2026-01-01T10:00:00.000Z`,
        updatedAt: new Date('2026-01-01T10:00:00Z'),
      });

      // the page is read again, the document is not
      listed(['/p/a', '2']);
      const second = await run();
      expect(second.blobs).toEqual([]);
      expect(site.asked.filter((p) => p === '/d/one.pdf')).toHaveLength(1);
      expect(bytes('/d/one.pdf')).toBe('ONE');
    });

    it('are left alone unless the section reads files', async () => {
      open();
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toEqual([]);
    });

    it('are dated as the page is, when the site gives no date', async () => {
      listed(['/p/a', '2026-01-01']);
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      const record = await run();
      expect(sentOf(record, '/d/one.pdf')?.updatedAt).toEqual(
        new Date('2026-01-01'),
      );
    });

    it('skip those skipFiles names, by pathname or by link text', async () => {
      open({ ...files, skipFiles: 'exam|secret' });
      serve(
        '/p/a',
        `<p>${TEXT}</p>${doc('/d/one.pdf', 'Exam')}${doc('/d/SECRET.pdf')}${doc('/d/two.docx', 'Notes')}`,
      );
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toEqual([
        k('/d/two.docx'),
      ]);
    });

    it('make a page of their own with no text to read', async () => {
      serve('/p/a', doc('/d/one.pdf'));
      await run();
      expect(thing('/p/a')).toBeDefined();
    });

    it('are sent without being fetched when the hub has them', async () => {
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      await run();
      // another section of the site, with the same page
      open({ ...files, name: 'More', sitemap: '/more.xml' });
      site.set('/more.xml', sitemap('/p/a'));
      site.asked = [];
      const record = await run();

      expect(record.blobs).toEqual([]);
      expect(site.asked).not.toContain('/d/one.pdf');
      expect(thing('/d/one.pdf')?.hash).toBeDefined();
    });

    it('a document two pages link is one thing, under the first page that read it', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      serve(
        '/p/b',
        `<p>${TEXT} again</p>${doc('/d/one.pdf')}${doc('/d/two.docx')}`,
      );
      const record = await run();

      expect(record.items.filter((i) => i.key === k('/d/one.pdf'))).toEqual([
        expect.objectContaining({ parent: k('/p/a') }),
      ]);
      expect(thing('/d/one.pdf')?.parent).toBe(k('/p/a'));
      expect(thing('/d/two.docx')?.parent).toBe(k('/p/b'));
      expect(
        hub.view('a').filter((t) => t.key === k('/d/one.pdf')),
      ).toHaveLength(1);
      expect(site.asked.filter((p) => p === '/d/one.pdf')).toHaveLength(1);
    });

    it('are closed when the page no longer links them', async () => {
      listed(['/p/a', '1']);
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}${doc('/d/two.docx')}`);
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toHaveLength(2);

      listed(['/p/a', '2']);
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/two.docx')}`);
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toEqual([
        k('/d/two.docx'),
      ]);
    });

    it('go with their page when it goes, and come back with the page that still links them when it is read', async () => {
      listed('/p/a', '/p/b', '/p/c');
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      serve('/p/b', `<p>${TEXT}</p>${doc('/d/two.docx')}`);
      serve('/p/c', `<p>${TEXT}</p>${doc('/d/two.docx')}${doc('/d/one.pdf')}`);
      await run();
      expect(thing('/d/two.docx')?.parent).toBe(k('/p/b'));

      // /p/b goes, and its document with it
      listed('/p/a', '/p/c');
      await run();
      expect(thing('/p/b')).toBeUndefined();
      expect(thing('/d/two.docx')).toBeUndefined();
      expect(thing('/d/one.pdf')?.parent).toBe(k('/p/a'));

      // /p/c is read again, and takes it over
      listed('/p/a', ['/p/c', 'again']);
      await run();
      expect(thing('/d/two.docx')?.parent).toBe(k('/p/c'));
      expect(bytes('/d/two.docx')).toBe('TWO');
    });

    it('are refused when the site answers with a page, and not stored', async () => {
      serve(
        '/p/a',
        `<p>${TEXT}</p>${doc('/d/one.pdf')}${doc('/d/two.docx')}${doc('/d/three.pdf')}`,
      );
      site.set('/d/one.pdf', {
        body: '<html>sign in</html>',
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
      site.set('/d/two.docx', { status: 302, headers: { location: '/login' } });
      site.set('/login', 'sign in');
      site.set('/d/three.pdf', 'THREE');
      const record = await run();

      expect(keys().filter((key) => key.includes('/d/'))).toEqual([
        k('/d/three.pdf'),
      ]);
      expect(record.fails.map((f) => [f.scope, f.kind])).toEqual([
        [k('/d/one.pdf'), 'not_found'],
        [k('/d/two.docx'), 'not_found'],
      ]);
      expect(state().pages['/p/a']).toMatchObject({ d: today() });
    });

    it('cut off partway leave the run going, and the page for another day', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      serve('/p/b');
      site.set('/d/one.pdf', { body: 'ON', end: 'cut' });
      const record = await run();

      expect(record.fails).toEqual([
        expect.objectContaining({ scope: k('/p/a'), kind: 'down' }),
      ]);
      expect(record.blobs).toEqual([]);
      expect(state().pages['/p/a']).toMatchObject({ a: today(), k: true });
      expect(thing('/p/b')).toBeDefined();
    });

    it('have their names without control characters', async () => {
      serve(
        '/p/a',
        `<p>${TEXT}</p>${doc('/d/a%00b%0A.pdf')}${doc('/d/x.pdf')}`,
      );
      site.set('/d/a%00b%0A.pdf', 'A');
      site.set('/d/x.pdf', 'X');
      const record = await run();
      expect(sentOf(record, '/d/a%00b%0A.pdf')?.title).toBe('ab.pdf');
    });

    it('too large for the hub are shown, not given', async () => {
      hub = new FakeHub({ maxContentBytes: 2 })
        .connector('website', { topType: 'course' })
        .user('a')
        .group('ftn', ['a']);
      open(files);
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      const record = await run();

      expect(thing('/d/one.pdf')).toMatchObject({ contentId: undefined });
      expect(record.blobs).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('too large'));
      expect(state().pages['/p/a']).toMatchObject({ d: today() });
    });

    it('that run out of budget leave the page unread for the next run', async () => {
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      // robots, sitemap, the page and the document's head: none for its bytes
      const first = await run({ maxRequests: 4 });
      expect(first.status).toBe('partial');
      expect(state().pages['/p/a']).toBeUndefined();

      // the hub frees the lease of a run that ends; the fake's runs out
      hub.advance(11 * 60_000);
      await run();
      expect(bytes('/d/one.pdf')).toBe('ONE');
      expect(state().pages['/p/a']).toBeDefined();
    });

    it('that robots.txt disallows are left alone', async () => {
      site.set('/robots.txt', 'User-agent: *\nDisallow: /d/');
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toEqual([]);
    });
  });

  describe('what the site answers', () => {
    it('removes a page it answers 404 or 410 to, once a later day agrees', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      await run();

      listed(['/p/a', '2'], ['/p/b', '2']);
      site.set('/p/a', 404);
      site.set('/p/b', 410);
      await run();
      expect(keys()).toHaveLength(3);
      expect(state().pages['/p/a']).toMatchObject({ b: 1, k: true });

      // not asked again the same day
      site.asked = [];
      await run();
      expect(pagesAsked()).toEqual([]);

      later(DAY);
      await run();
      expect(keys()).toEqual([SECTION]);
      expect(state().pages).toEqual({});
    });

    it('stops at ten in a row, removing nothing', async () => {
      const paths = Array.from(
        { length: 12 },
        (_, i) => `/p/${String(i).padStart(2, '0')}`,
      );
      listed(...paths);
      for (const p of paths) serve(p);
      await run();

      listed(...paths.map((p) => [p, '2'] as [string, string]));
      for (const p of paths) site.set(p, 404);
      later(DAY);
      await run();
      site.asked = [];
      later(DAY);
      const record = await run();

      expect(pagesAsked()).toHaveLength(10);
      expect(keys()).toHaveLength(13);
      expect(record.status).toBe('partial');
    });

    it('stops the run on 429 or 503, state saved, access kept', async () => {
      for (const status of [429, 503]) {
        open();
        site.asked = [];
        listed('/p/a', '/p/b', '/p/c');
        serve('/p/a');
        site.set('/p/b', status);
        serve('/p/c');
        const record = await run();

        expect(pagesAsked()).toEqual(['/p/a', '/p/b']);
        expect(Object.keys(state().pages)).toEqual(['/p/a']);
        expect(record.status).toBe('partial');
        expect(record.fails[0]).toMatchObject({
          scope: '',
          kind: status === 429 ? 'rate_limited' : 'down',
        });
        expect(thing('/p/a')).toBeDefined();
      }
    });

    it('skips other failures unread, and stops after 20 in a row', async () => {
      const paths = Array.from(
        { length: 25 },
        (_, i) => `/p/${String(i).padStart(2, '0')}`,
      );
      listed(...paths);
      for (const p of paths) site.set(p, 500);
      serve('/p/00');
      await run();
      expect(pagesAsked()).toHaveLength(21);

      // the failed are not asked again that day, and the rest go on
      site.asked = [];
      serve('/p/22');
      await run();
      expect(pagesAsked()).toEqual(['/p/21', '/p/22', '/p/23', '/p/24']);
      expect(state().pages['/p/05']).toMatchObject({ a: today(), d: 0 });
    });

    it('asks a failed page again another day, after every other page', async () => {
      listed('/p/a', '/p/b', '/p/c');
      site.set('/p/a', 500);
      serve('/p/b');
      serve('/p/c');
      await run();
      expect(pagesAsked()).toEqual(['/p/a', '/p/b', '/p/c']);

      // all due again by revisit; the one that failed comes last
      open({ revisitDays: 1 }, {
        v: 1,
        pages: {
          ...state().pages,
          '/p/b': { ...state().pages['/p/b'], d: 1 },
          '/p/c': { ...state().pages['/p/c'], d: 2 },
        },
      } as unknown as Json);
      site.asked = [];
      later(DAY);
      serve('/p/a');
      await run();
      expect(pagesAsked()).toEqual(['/p/b', '/p/c', '/p/a']);
      expect(state().pages['/p/a']).not.toHaveProperty('a');
    });

    it('treats a redirect to another origin, or to another page, as a failure, and follows one on the site', async () => {
      listed('/p/a', '/p/b', '/p/c');
      site.set('/p/a', {
        status: 302,
        headers: { location: 'https://elsewhere.example.org/p/x' },
      });
      site.set('/p/b', { status: 301, headers: { location: '/p/b/' } });
      serve('/p/b/');
      site.set('/p/c', { status: 301, headers: { location: '/p/d' } });
      serve('/p/d');
      await run();

      expect(site.elsewhere).toEqual([]);
      expect(keys()).toEqual([k('/p/b'), SECTION]);
      expect(state().pages['/p/a']).toMatchObject({ d: 0, a: today() });
      expect(state().pages['/p/c']).toMatchObject({ d: 0, a: today() });
    });

    it('counts a redirect’s hop against the budget', async () => {
      listed('/p/b');
      site.set('/p/b', { status: 301, headers: { location: '/p/c' } });
      serve('/p/c');
      await run({ maxRequests: 3 });
      expect(keys()).toEqual([SECTION]);
    });

    it('does not take a sitemap bigger than 16 MiB, and fails the run as the source down', async () => {
      site.set('/sitemap.xml', 'x'.repeat(16 * 1024 * 1024 + 10));
      const record = await run();
      expect(keys()).toEqual([SECTION]);
      expect(record.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'down' }),
      ]);
      expect(warn).toHaveBeenCalled();
    });
  });

  describe('removals', () => {
    const paths = ['/p/a', '/p/b', '/p/c', '/p/d'];
    beforeEach(async () => {
      listed(...paths);
      for (const p of paths) serve(p);
      await run();
    });

    it('take a page the sitemap no longer lists', async () => {
      listed('/p/a', '/p/b', '/p/c');
      await run();
      expect(thing('/p/d')).toBeUndefined();
      expect(Object.keys(state().pages).sort()).toEqual([
        '/p/a',
        '/p/b',
        '/p/c',
      ]);
    });

    it('forget the pages a changed exclude no longer takes', async () => {
      open({ exclude: '/[cd]$' }, hub.connection(id).state);
      await run();
      expect(Object.keys(state().pages).sort()).toEqual(['/p/a', '/p/b']);
    });

    it('are held back when the sitemap lists fewer than half of what is kept', async () => {
      listed('/p/a');
      await run();
      expect(keys()).toHaveLength(5);
      expect(Object.keys(state().pages)).toHaveLength(4);
      expect(warn).toHaveBeenCalled();

      listed('/p/a', '/p/b');
      await run();
      expect(keys()).toEqual([k('/p/a'), k('/p/b'), SECTION]);
    });

    it('are none for a sitemap that fails, and the section waits', async () => {
      site.set('/sitemap.xml', 500);
      const record = await run();
      expect(keys()).toHaveLength(5);
      expect(record.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'down' }),
      ]);
      expect(Object.keys(state().pages)).toHaveLength(4);
    });
  });

  describe('completing the section', () => {
    it('says the list is whole once a run sent every page the sitemap lists, and not before', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      const partly = await run({ maxRequests: 3 });
      expect(partly.completes).toEqual([]);

      open();
      const whole = await run();
      expect(whole.completes).toEqual([SECTION]);

      // nothing was due: the pages are not sent, the rest is as it was
      const none = await run();
      expect(none.completes).toEqual([]);
      expect(keys()).toHaveLength(3);
    });

    it('is not held back by a page robots.txt disallows or one with nothing to keep', async () => {
      site.set('/robots.txt', 'User-agent: *\nDisallow: /p/private/');
      listed('/p/a', '/p/private/b', '/p/short');
      serve('/p/a');
      serve('/p/private/b');
      serve('/p/short', 'x');
      const first = await run();
      expect(first.completes).toEqual([SECTION]);
      expect(keys()).toEqual([k('/p/a'), SECTION]);

      // the page never kept is known not to be: a later run that sends the
      // one that changed is still whole
      listed(['/p/a', '2027-01-01'], '/p/private/b', '/p/short');
      site.asked = [];
      const again = await run();
      expect(pagesAsked()).toEqual(['/p/a']);
      expect(again.completes).toEqual([SECTION]);
    });

    it('closes a page that was forgotten and then dropped by the sitemap', async () => {
      listed('/p/a', '/p/b');
      serve('/p/a');
      serve('/p/b');
      await run();
      expect(keys()).toContain(k('/p/b'));

      // its state is gone with the page: nothing says it was ever sent
      state().pages = {};
      listed('/p/a');
      const second = await run();
      expect(second.completes).toEqual([SECTION]);
      expect(keys()).toEqual([k('/p/a'), SECTION]);
    });
  });
});
