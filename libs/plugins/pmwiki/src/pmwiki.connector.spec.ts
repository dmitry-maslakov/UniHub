import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { contentIdOf } from '@app/connector-kit';
import { MemorySitePace, type Json } from '@app/plugin-sdk';
import { RecordingHub, type HeldThing } from '@app/plugin-sdk/testing';
import { pmwikiSettings } from './pmwiki.config.js';
import { PmwikiConnector } from './pmwiki.connector.js';
import {
  ALGEBRA,
  ANA,
  CALCULUS,
  changesAt,
  DEPT,
  FakeSite,
  farm,
  fileKey,
  keyOf,
  setChanges,
  SITE,
  STATISTICS,
  TEACHING,
  wikiPage,
  type Stamps,
} from './pmwiki.fakes.js';

// every page starts a worker thread, seconds each on a busy CI runner
vi.setConfig({ testTimeout: 30_000 });

const site = new FakeSite().listen();
const DAY = 86_400_000;

let stamps: Stamps;
let hub: RecordingHub;
// the connections of the case, of the group's wikis
let connections: string[];
let warn: MockInstance;
beforeEach(() => {
  hub = new RecordingHub();
  connections = [];
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  stamps = farm(site);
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

const connect = (url: string, state?: Json) => {
  const id = hub.connect({ kind: 'wiki', settings: { url }, state });
  connections.push(id);
  return id;
};

// what the group's connections hold, one thing per key
const view = (): HeldThing[] => [
  ...new Map(
    connections.flatMap((id) => hub.links(id)).map((t) => [t.key, t]),
  ).values(),
];

const connector = (env: Record<string, string> = {}) =>
  new PmwikiConnector(
    pmwikiSettings.parse({ PMWIKI_DELAY_MS: '0', ...env }),
    new MemorySitePace(),
  );

// One run of a connection of a wiki, answering what it sent
const synced = async (
  id: string,
  env: Record<string, string> = {},
  signal?: AbortSignal,
) => {
  site.asked = [];
  return hub.sync(connector(env), id, { signal });
};

const ana = () => connect(ANA);
const keys = () => view().map((t) => t.key);
const pagesRead = () =>
  site.requests.filter((r) => r.startsWith('GET') && !r.includes('?n='));
const heads = () => site.requests.filter((r) => r.startsWith('HEAD'));
const bodyOf = (key: string) =>
  connections
    .map((id) => hub.bytes(id, key))
    .find(Boolean)
    ?.toString();

// the stamps now say Algebra's page changed
const changed = (...pagesOf: string[]) => {
  for (const at of pagesOf) stamps[at] = '2026-11-26 09:00 UTC+1';
  setChanges(site, stamps);
};

describe('PmwikiConnector', () => {
  describe('configure', () => {
    it.each([
      'http://faculty.example.edu/ana/',
      'https://faculty.example.edu:8443/ana/',
      'https://faculty.example.edu/ana/?n=Main.Home',
      'https://10.0.0.1/ana/',
      'not an address',
      '',
    ])('refuses %j as plain text', async (url) => {
      const answer = await connector().configure({
        kind: 'wiki',
        answers: { url },
        owner: 'group',
      });
      expect(answer).toEqual({ error: expect.stringContaining('https') });
    });
  });

  describe('the courses', () => {
    it("are each page its Teaching page links once, named by its line and its page's wiki, the department's another wiki's not among them", async () => {
      const run = await synced(ana());

      const tops = view().filter((t) => t.type === 'course');
      expect(tops.map((t) => [t.key, t.title])).toEqual([
        [keyOf(ALGEBRA), 'Algebra, Software engineering, I year (Ana Anić)'],
        [keyOf(CALCULUS), 'Calculus, Mechanics, I year (Ana Anić)'],
        // its own slides make the index a course
        [keyOf(TEACHING), 'Teaching (Ana Anić)'],
      ]);
      expect(run.status).toBe('succeeded');
      // nothing asked of another site
      expect(site.agents).toEqual(new Set(['course-sync']));
      expect(keys().some((k) => k.includes('/dept/'))).toBe(false);
    });

    it('take the home page of the Courses group for a wiki with no Teaching page', async () => {
      await synced(connect(DEPT));
      expect(pagesRead()).toContain('GET /dept/Courses');
      expect(
        view()
          .filter((t) => t.type === 'course')
          .map((t) => t.key),
      ).toEqual([keyOf(STATISTICS)]);
    });

    it('go, with all under them, when no index links them any longer, and a new one comes', async () => {
      const id = ana();
      await synced(id);
      stamps[TEACHING] = '2026-11-25 09:00 UTC+1';
      site.set(
        TEACHING,
        wikiPage(
          'Ana Anić',
          TEACHING,
          `<ul><li><a class='wikilink' href='/ana/Calculus'>Calculus</a>, Mechanics, I year</li>
          <li><a class='wikilink' href='/ana/Logic'>Logic</a>, I year</li></ul>`,
        ),
      );
      site.set(
        `${ANA}Logic`,
        wikiPage('Ana Anić', `${ANA}Logic`, '<p>Logic</p>'),
      );
      setChanges(site, stamps);
      await synced(id);

      const tops = view()
        .filter((t) => t.type === 'course')
        .map((t) => t.key);
      expect(tops).toEqual([keyOf(CALCULUS), keyOf(`${ANA}Logic`)]);
      // nothing of Algebra is left under it
      expect(keys().filter((k) => k.includes('Algebra'))).toEqual([]);
    });

    it('stay as they were while the wiki fails, and the run says it is down', async () => {
      const id = ana();
      await synced(id);
      const before = keys();
      site.set(changesAt(ANA), 500);
      const run = await synced(id);
      expect(keys()).toEqual(before);
      expect(run.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'down' }),
      ]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('answered 500'),
      );
    });
  });

  describe('a course', () => {
    it('is its page as a post, dated by its last change, and its files with their size, date and type', async () => {
      const id = ana();
      await synced(id);
      const seen = view();
      const algebra = keyOf(ALGEBRA);

      const post = seen.find((t) => t.key === `${algebra}#wikitext`);
      expect(post).toMatchObject({ type: 'post', parent: algebra });
      expect(post?.contentId).toBeUndefined();
      const sent = hub.history(id)[0];
      expect(sent.items.find((i) => i.key === `${algebra}#wikitext`)).toEqual({
        key: `${algebra}#wikitext`,
        parent: algebra,
        type: 'post',
        title: 'Algebra, Software engineering, I year (Ana Anić)',
        url: ALGEBRA,
        publishedAt: new Date('2026-11-18T11:01:00Z'),
        text: expect.stringContaining('FIRST TEST on Saturday'),
      });

      const tasks = fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf');
      expect(sent.items.find((i) => i.key === tasks)).toEqual({
        key: tasks,
        parent: algebra,
        type: 'file',
        title: 'tasks.pdf',
        url: `${SITE}/ana/uploads/Algebra/tasks.pdf`,
        size: 5,
        mime: 'application/pdf',
        updatedAt: new Date('2022-01-25T11:34:03Z'),
        contentId: contentIdOf({
          url: `${SITE}/ana/uploads/Algebra/tasks.pdf`,
          lastModified: new Date('2022-01-25T11:34:03Z'),
          size: 5,
        }),
      });
      expect(
        seen.filter((t) => t.parent === algebra && t.type === 'file'),
      ).toHaveLength(3);
    });

    it('has the bytes of its files, an upload of a page’s type too, and of its slides', async () => {
      await synced(ana());
      expect(bodyOf(fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf'))).toBe(
        'TASKS',
      );
      expect(bodyOf(fileKey(ALGEBRA, '/ana/uploads/Algebra/results.htm'))).toBe(
        '<p>results</p>',
      );
      expect(bodyOf(fileKey(TEACHING, '/ana/uploads/Main/slides.pdf'))).toBe(
        'SLIDES',
      );
    });

    it('is read again when its page changes, else after PMWIKI_REVISIT_DAYS', async () => {
      const id = ana();
      await synced(id);
      const second = await synced(id);
      // the recent changes, and nothing else
      expect(site.requests).toEqual([
        `GET ${changesAt(ANA).replace(SITE, '')}`,
      ]);
      expect(second.items).toEqual([]);

      changed(CALCULUS);
      const third = await synced(id);
      expect(pagesRead()).toEqual(['GET /ana/Calculus']);
      expect(heads()).toEqual(['HEAD /ana/uploads/Main/limits.pdf']);
      // its file is the hub's already
      expect(third.blobs).toEqual([]);

      later(7 * DAY);
      await synced(id);
      // the index's links are read again, and their pages serve the pass
      expect(pagesRead()).toEqual(
        expect.arrayContaining(['GET /ana/Teaching', 'GET /ana/Calculus']),
      );
      expect(heads()).toContain('HEAD /ana/uploads/Main/limits.pdf');
    });

    it('closes the files the site says are gone, and those its page no longer links once the list is whole', async () => {
      const id = ana();
      await synced(id);
      changed(ALGEBRA);
      site.set(
        ALGEBRA,
        wikiPage(
          'Ana Anić',
          ALGEBRA,
          `<p>Second test soon.</p>
          <a href='/ana/uploads/Algebra/tasks.pdf'>Tasks</a>
          <a href='/ana/uploads/Algebra/results.htm'>Results</a>`,
        ),
      );
      site.set('/ana/uploads/Algebra/tasks.pdf', 500);
      site.set('/ana/uploads/Algebra/results.htm', 404);
      await synced(id);

      const files = () =>
        keys().filter((k) => k.startsWith(`${keyOf(ALGEBRA)}|`));
      // results.htm is gone; tasks.pdf, told nothing of, may be there still,
      // so the list isn't whole and theory.pdf, unlinked, stays for now
      expect(files()).toEqual([
        fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf'),
        fileKey(ALGEBRA, '/books/theory.pdf'),
      ]);

      site.file('/ana/uploads/Algebra/tasks.pdf', 'TASKS');
      later(DAY);
      await synced(id);
      expect(files()).toEqual([
        fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf'),
      ]);
    });

    it('takes no page in a file’s place outside the uploads', async () => {
      site.set('/books/theory.pdf', '<html>log in</html>');
      await synced(ana());
      expect(keys()).not.toContain(fileKey(ALGEBRA, '/books/theory.pdf'));
      expect(warn).toHaveBeenCalledWith(
        '/books/theory.pdf: answered with a page',
      );
    });

    it('answered as another page keeps what it had, and is tried again another day', async () => {
      const id = ana();
      await synced(id);
      const before = keys();
      changed(ALGEBRA);
      site.set(
        ALGEBRA,
        wikiPage('Ana Anić', `${ANA}Site/Login`, '<p>Log in to read this</p>'),
      );
      const run = await synced(id);
      expect(keys()).toEqual(before);
      expect(run.fails).toEqual([
        expect.objectContaining({ scope: keyOf(ALGEBRA), kind: 'down' }),
      ]);
      expect(warn).toHaveBeenCalledWith(
        `/ana/Algebra/Html: answered as ${ANA}Site/Login`,
      );
      await synced(id);
      expect(pagesRead()).toEqual([]);
      later(DAY);
      await synced(id);
      expect(pagesRead()).toEqual(['GET /ana/Algebra/Html']);
    });
  });

  describe('the run', () => {
    it('reads as many files as fit in its requests, and the next run goes on', async () => {
      const id = ana();
      const env = { PMWIKI_MAX_REQUESTS: '12' };
      await synced(id, env);
      expect(site.asked.length).toBeLessThanOrEqual(12);
      const seen = () =>
        view().filter((t) => t.type === 'file' && t.hash).length;
      for (let runs = 0; runs < 8 && seen() < 5; runs++) await synced(id, env);
      expect(view().filter((t) => t.type === 'course')).toHaveLength(3);
      // tasks, results, theory, limits, slides
      expect(seen()).toBe(5);

      // all of it in: a run then asks only what changed
      await synced(id, env);
      expect(site.requests).toHaveLength(1);
    });

    it('ends as rate limited on 429 or 503, its state saved, and the next run goes on', async () => {
      const id = ana();
      site.set(CALCULUS, 503);
      const limited = await synced(id);
      expect(limited.status).toBe('partial');
      expect(limited.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'rate_limited' }),
      ]);
      expect(hub.connection(id).state).toMatchObject({ v: 2 });

      site.set(CALCULUS, wikiPage('Ana Anić', CALCULUS, '<p>Limits.</p>'));
      await synced(id);
      expect(keys()).toContain(keyOf(CALCULUS));

      changed(ALGEBRA);
      site.set('/ana/uploads/Algebra/tasks.pdf', 429);
      const again = await synced(id);
      expect(again.fails).toEqual([
        expect.objectContaining({ scope: '', kind: 'rate_limited' }),
      ]);
      // what it held stays
      expect(keys()).toContain(
        fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf'),
      );
    });

    it('leaves alone what robots.txt disallows', async () => {
      site.set('/robots.txt', 'User-agent: *\nDisallow: /books/');
      await synced(ana());
      expect(site.requests.some((r) => r.includes('/books/'))).toBe(false);
      expect(keys()).not.toContain(fileKey(ALGEBRA, '/books/theory.pdf'));
    });

    it('stops on the signal', async () => {
      const stop = new AbortController();
      stop.abort(new Error('time is up'));
      await expect(synced(ana(), {}, stop.signal)).rejects.toThrow(
        'time is up',
      );
    });
  });
});
