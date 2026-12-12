import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { MemorySitePace, type Json, type RunItem } from '@app/plugin-sdk';
import { RecordingHub, type RunRecord } from '@app/plugin-sdk/testing';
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

let hub: RecordingHub;
let id: string;
let warn: MockInstance;

// a section of the site, as a connection
const open = (
  settings: Record<string, Json> = {},
  state: Json | null = null,
) => {
  id = hub.connect({
    kind: 'section',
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
  hub = new RecordingHub();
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
  });

  describe('request budget and signal', () => {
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
  });

  describe('the page', () => {
    beforeEach(() => listed('/p/a'));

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
  });

  describe('documents', () => {
    beforeEach(() => {
      open(files);
      listed('/p/a');
      site.set('/d/one.pdf', 'ONE');
      site.set('/d/two.docx', 'TWO');
    });
    const bytes = (path: string) => hub.bytes(id, k(path))?.toString();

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
      expect(keys().filter((key) => key === k('/d/one.pdf'))).toHaveLength(1);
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

    it('that robots.txt disallows are left alone', async () => {
      site.set('/robots.txt', 'User-agent: *\nDisallow: /d/');
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      await run();
      expect(keys().filter((key) => key.includes('/d/'))).toEqual([]);
    });

    it('too large for the hub are shown, not given', async () => {
      hub = new RecordingHub({ maxContentBytes: 2 });
      open(files);
      serve('/p/a', `<p>${TEXT}</p>${doc('/d/one.pdf')}`);
      const record = await run();

      expect(thing('/d/one.pdf')?.contentId).toBeUndefined();
      expect(record.blobs).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('too large'));
      expect(state().pages['/p/a']).toMatchObject({ d: today() });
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
  });
});
