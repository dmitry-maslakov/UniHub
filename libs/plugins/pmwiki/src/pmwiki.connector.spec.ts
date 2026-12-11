import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { contentIdOf } from '@app/connector-kit';
import { MemorySitePace } from '@app/plugin-sdk';
import { FakeHub } from '@app/plugin-sdk/testing';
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
  pages,
  pagesAt,
  changes,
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
let hub: FakeHub;
let warn: MockInstance;
beforeEach(() => {
  hub = new FakeHub().connector('pmwiki', { topType: 'course' }).user('u');
  hub.group('ftn', ['u']);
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

const connect = (url: string) =>
  hub.connect({
    connector: 'pmwiki',
    kind: 'wiki',
    owner: { group: 'ftn' },
    settings: { url },
  });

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
const keys = () => hub.view('u').map((t) => t.key);
const pagesRead = () =>
  site.requests.filter((r) => r.startsWith('GET') && !r.includes('?n='));
const heads = () => site.requests.filter((r) => r.startsWith('HEAD'));
const bodyOf = (key: string) => hub.bytes('u', key)?.toString();

// the stamps now say Algebra's page changed
const changed = (...pagesOf: string[]) => {
  for (const at of pagesOf) stamps[at] = '2026-11-26 09:00 UTC+1';
  setChanges(site, stamps);
};

describe('PmwikiConnector', () => {
  describe('configure', () => {
    it("gives a wiki's address a slash at its end, and names the connection by it", async () => {
      expect(
        await connector().configure({
          kind: 'wiki',
          step: '',
          answers: { url: 'https://faculty.example.edu/ana' },
          owner: 'group',
        }),
      ).toEqual({
        done: {
          settings: { url: 'https://faculty.example.edu/ana/' },
          secrets: {},
          label: 'faculty.example.edu/ana',
          identity: 'https://faculty.example.edu/ana/',
        },
      });
    });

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
        step: '',
        answers: { url },
        owner: 'group',
      });
      expect(answer).toEqual({ error: expect.stringContaining('https') });
    });
  });

  describe('the courses', () => {
    it("are each page its Teaching page links once, named by its line and its page's wiki, the department's another wiki's not among them", async () => {
      const run = await synced(ana());

      const tops = hub.view('u').filter((t) => t.type === 'course');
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
        hub
          .view('u')
          .filter((t) => t.type === 'course')
          .map((t) => t.key),
      ).toEqual([keyOf(STATISTICS)]);
    });

    it('read each page once a run, whatever links it', async () => {
      await synced(ana());
      const asked = pagesRead();
      expect(asked).toEqual([...new Set(asked)]);
      // Algebra came by Ana's other address
      expect(asked).toContain('GET /~Ana/Algebra_X.html');
      expect(asked).not.toContain('GET /ana/Algebra/Html');
    });

    it('are seen by the group, and by no one else', async () => {
      hub.user('x');
      await synced(ana());
      expect(hub.view('u').length).toBeGreaterThan(0);
      expect(hub.view('x')).toEqual([]);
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

      const tops = hub
        .view('u')
        .filter((t) => t.type === 'course')
        .map((t) => t.key);
      expect(tops).toEqual([keyOf(CALCULUS), keyOf(`${ANA}Logic`)]);
      // nothing of Algebra is left under it
      expect(keys().filter((k) => k.includes('Algebra'))).toEqual([]);
    });

    it('have their own links confirmed by each read of the index, and its Complete is of the top level', async () => {
      const id = ana();
      await synced(id);
      const second = await synced(id);
      // the index is not read: nothing to confirm, nothing to close
      expect(second.completes).toEqual([]);

      later(7 * DAY);
      const third = await synced(id);
      const tops = third.items
        .filter((i) => i.type === 'course')
        .map((i) => i.key);
      expect(tops).toEqual(
        expect.arrayContaining([keyOf(ALGEBRA), keyOf(CALCULUS)]),
      );
      expect(third.completes).toContain('');
    });

    it('are not asked of again for a link they were told by', async () => {
      const id = ana();
      await synced(id);
      stamps[TEACHING] = '2026-11-25 09:00 UTC+1';
      setChanges(site, stamps);
      const before = keys();
      await synced(id);
      expect(pagesRead()).toEqual(['GET /ana/Teaching']);
      expect(keys()).toEqual(before);
    });

    it('ask again of a link the site says is not there only at a revisit', async () => {
      site.set(
        TEACHING,
        wikiPage(
          'Ana Anić',
          TEACHING,
          `<ul><li><a href='/ana/Gone'>Gone</a>, I year</li><li><a href='/ana/Calculus'>Calculus</a></li></ul>`,
        ),
      );
      const asks = () => site.requests.filter((r) => r === 'GET /ana/Gone');
      const id = ana();
      await synced(id);
      expect(asks()).toHaveLength(1);
      stamps[TEACHING] = '2026-11-25 09:00 UTC+1';
      setChanges(site, stamps);
      await synced(id);
      // the index read again, the link known to be none
      expect(pagesRead()).toContain('GET /ana/Teaching');
      expect(asks()).toHaveLength(0);
      later(7 * DAY);
      await synced(id);
      expect(asks()).toHaveLength(1);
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
      const view = hub.view('u');
      const algebra = keyOf(ALGEBRA);

      const post = view.find((t) => t.key === `${algebra}#wikitext`);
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
        view.filter((t) => t.parent === algebra && t.type === 'file'),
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
      expect(pagesRead()).toEqual(
        expect.arrayContaining(['GET /ana/Teaching', 'GET /ana/Algebra/Html']),
      );
    });

    it('gets a file again when the site says it changed', async () => {
      const id = ana();
      await synced(id);
      site.file(
        '/ana/uploads/Algebra/tasks.pdf',
        'TASKS v2',
        'Wed, 25 Nov 2026 10:00:00 GMT',
      );
      later(7 * DAY);
      const run = await synced(id);
      expect(run.blobs).toHaveLength(1);
      expect(bodyOf(fileKey(ALGEBRA, '/ana/uploads/Algebra/tasks.pdf'))).toBe(
        'TASKS v2',
      );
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

    it('that the site says is gone is told as not found, and closed', async () => {
      const id = ana();
      await synced(id);
      changed(CALCULUS);
      site.set(CALCULUS, 404);
      const run = await synced(id);
      expect(run.fails).toEqual([
        expect.objectContaining({ scope: keyOf(CALCULUS), kind: 'not_found' }),
      ]);
    });

    it('that fails is tried again another day, the others read', async () => {
      site.set(CALCULUS, 500);
      const id = ana();
      await synced(id);
      expect(keys()).not.toContain(keyOf(CALCULUS));
      expect(keys()).toContain(keyOf(ALGEBRA));

      site.set(CALCULUS, wikiPage('Ana Anić', CALCULUS, '<p>Limits.</p>'));
      await synced(id);
      expect(keys()).not.toContain(keyOf(CALCULUS));
      later(DAY);
      await synced(id);
      expect(keys()).toContain(keyOf(CALCULUS));
    });
  });

  describe('the run', () => {
    it('reads as many files as fit in its requests, and the next run goes on', async () => {
      const id = ana();
      const env = { PMWIKI_MAX_REQUESTS: '12' };
      await synced(id, env);
      expect(site.asked.length).toBeLessThanOrEqual(12);
      const seen = () =>
        hub.view('u').filter((t) => t.type === 'file' && t.hash).length;
      for (let runs = 0; runs < 8 && seen() < 5; runs++) await synced(id, env);
      expect(hub.view('u').filter((t) => t.type === 'course')).toHaveLength(3);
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

    it('reads a course again whose Complete the hub ignored, the run ending partial', async () => {
      const id = ana();
      await synced(id);
      const files = () =>
        keys().filter((k) => k.startsWith(`${keyOf(ALGEBRA)}|`));
      expect(files()).toContain(fileKey(ALGEBRA, '/books/theory.pdf'));

      // Algebra drops its files, then Calculus is limited
      changed(ALGEBRA, CALCULUS);
      site.set(
        ALGEBRA,
        wikiPage('Ana Anić', ALGEBRA, '<p>No files any more.</p>'),
      );
      site.set(CALCULUS, 429);
      const limited = await synced(id);
      expect(limited.status).toBe('partial');
      expect(files()).toContain(fileKey(ALGEBRA, '/books/theory.pdf'));

      site.set(CALCULUS, wikiPage('Ana Anić', CALCULUS, '<p>Limits.</p>'));
      await synced(id);
      expect(files()).toEqual([]);
    });

    it("leaves the wiki as it was when robots.txt can't be read, and ends on its 503", async () => {
      const id = ana();
      await synced(id);
      const before = keys();
      site.set('/robots.txt', 500);
      later(7 * DAY);
      await synced(id);
      expect(keys()).toEqual(before);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('robots.txt: the site answered 500'),
      );
      site.set('/robots.txt', 503);
      const run = await synced(id);
      expect(run.fails).toEqual([
        expect.objectContaining({ kind: 'rate_limited' }),
      ]);
    });

    it('gets many courses in over runs of few requests, never past them', async () => {
      const wiki = many(8);
      const id = connect(wiki);
      const asked: number[] = [];
      const files = () => hub.view('u').filter((t) => t.hash).length;
      for (let runs = 0; runs < 25 && files() < 16; runs++) {
        await synced(id, { PMWIKI_MAX_REQUESTS: '8' });
        asked.push(site.asked.length);
      }
      expect(Math.max(...asked)).toBeLessThanOrEqual(8);
      expect(hub.view('u').filter((t) => t.type === 'course')).toHaveLength(8);
      expect(files()).toBe(16);
    }, 120_000);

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

    it('counts a state of a shape it does not know as none', async () => {
      const id = hub.connect({
        connector: 'pmwiki',
        kind: 'wiki',
        owner: { group: 'ftn' },
        settings: { url: ANA },
        state: { v: 1, wikis: 'nope' },
      });
      await synced(id);
      expect(hub.view('u').filter((t) => t.type === 'course')).toHaveLength(3);
      expect(hub.connection(id).state).toMatchObject({ v: 2 });
    });

    it('keeps its state to the pages’ own, no hub’s knowledge in it', async () => {
      const id = ana();
      await synced(id);
      const state = hub.connection(id).state as {
        courses: Record<string, object>;
      };
      expect(Object.values(state.courses)[0]).toEqual({
        n: expect.any(String),
        m: expect.any(String),
        d: expect.any(Number),
      });
    });
  });
});

// A wiki of `count` courses on its Teaching page, each a page with two
// files
function many(count: number) {
  const wiki = `${SITE}/many/`;
  const courses = Array.from({ length: count }, (_, i) => `${wiki}C${i}`);
  const time = '2026-11-20 10:00 UTC+1';
  site.set(
    changesAt(wiki),
    changes(
      'Many',
      wiki,
      ['Main.Teaching', `${wiki}Teaching`, time],
      ...courses.map((c) => [`Main.${c.replace(wiki, '')}`, c, time] as const),
    ),
  );
  site.set(pagesAt(wiki), pages('Many', wiki, ['Main', ['Teaching']]));
  site.set(
    `${wiki}Teaching`,
    wikiPage(
      'Many',
      `${wiki}Teaching`,
      `<ul>${courses.map((c, i) => `<li><a href='${c}'>Course ${i}</a></li>`).join('')}</ul>`,
    ),
  );
  for (const [i, c] of courses.entries()) {
    site.set(
      c,
      wikiPage(
        'Many',
        c,
        `<p>Course ${i}</p><a href='/many/uploads/C${i}/a.pdf'>a</a><a href='/many/uploads/C${i}/b.pdf'>b</a>`,
      ),
    );
    site.file(`/many/uploads/C${i}/a.pdf`, `A${i}`);
    site.file(`/many/uploads/C${i}/b.pdf`, `B${i}`);
  }
  return wiki;
}
