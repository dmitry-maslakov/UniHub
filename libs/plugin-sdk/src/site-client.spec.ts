import { text } from 'node:stream/consumers';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { RateLimitedError } from './errors.js';
import {
  OutOfBudgetError,
  RequestFailedError,
  RobotsUnreadableError,
  SiteClient,
} from './site-client.js';
import { MemorySitePace, SitePace } from './site-pace.js';

// A made-up site, and another it must not reach.
const SITE = 'https://faculty.example.edu';
const ELSEWHERE = 'https://elsewhere.example.org';

const asked: { path: string; agent: string | null }[] = [];
const elsewhere: string[] = [];
// what /robots.txt answers: a body, or a status with none
let robots: string | number = 404;
const server = setupServer(
  http.get(`${SITE}/*`, async ({ request }) => {
    const { pathname } = new URL(request.url);
    asked.push({
      path: pathname,
      agent: request.headers.get('user-agent'),
    });
    if (pathname === '/robots.txt')
      return typeof robots === 'number'
        ? new HttpResponse(null, { status: robots })
        : new HttpResponse(robots);
    if (pathname === '/away')
      return new HttpResponse(null, {
        status: 302,
        headers: { location: `${ELSEWHERE}/x` },
      });
    if (pathname.startsWith('/hop/')) {
      const left = Number(pathname.slice(5));
      return new HttpResponse(null, {
        status: 301,
        headers: { location: left ? `/hop/${left - 1}` : '/end' },
      });
    }
    if (pathname === '/slow') {
      await delay(500);
      return new HttpResponse('late');
    }
    if (pathname === '/busy')
      return new HttpResponse(null, {
        status: 429,
        headers: { 'retry-after': '120' },
      });
    if (pathname === '/away-for-now')
      return new HttpResponse(null, {
        status: 503,
        headers: { 'retry-after': 'Wed, 21 Oct 2099 07:28:00 GMT' },
      });
    if (pathname === '/broken')
      return new HttpResponse('oops', { status: 503 });
    if (pathname === '/big') return new HttpResponse('x'.repeat(2048));
    if (pathname === '/hang.pdf')
      return new HttpResponse(
        new ReadableStream({
          start: (stream) => stream.enqueue(new TextEncoder().encode('ab')),
        }),
      );
    return new HttpResponse(`page ${pathname}`, {
      headers: { 'content-type': 'Text/HTML; charset=utf-8' },
    });
  }),
  http.head(`${SITE}/*`, ({ request }) => {
    const { pathname } = new URL(request.url);
    asked.push({ path: `HEAD ${pathname}`, agent: null });
    if (pathname === '/moved.pdf')
      return new HttpResponse(null, {
        status: 301,
        headers: { location: '/notes.pdf' },
      });
    if (pathname === '/bare') return new HttpResponse(null);
    return new HttpResponse(null, {
      headers: {
        'content-type': 'application/pdf',
        'content-length': '24241',
        'last-modified': 'Tue, 25 Jan 2022 11:34:03 GMT',
      },
    });
  }),
  http.get(`${ELSEWHERE}/*`, ({ request }) => {
    elsewhere.push(new URL(request.url).pathname);
    return new HttpResponse('elsewhere');
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  asked.length = 0;
  elsewhere.length = 0;
  robots = 404;
});
afterAll(() => server.close());

const client = (options: object = {}) =>
  new SiteClient({
    origin: SITE,
    userAgent: 'reader',
    delayMs: 0,
    maxRequests: 10,
    signal: new AbortController().signal,
    ...options,
  });
const at = (path: string) => new URL(`${SITE}${path}`);
// a MemorySitePace that keeps when each turn it hands out starts: what a
// client is held to. When a request reaches the site is no measure of it,
// as under load one comes late by however long sending it took
const recordedPace = () => {
  const turns: number[] = [];
  const pace = new (class extends MemorySitePace {
    override async take(host: string, gapMs: number) {
      // the clock the pace reads, read once
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const taken = super.take(host, gapMs);
      clock.mockRestore();
      const wait = await taken;
      turns.push(now + wait);
      return wait;
    }
  })();
  const gaps = () => {
    const sorted = [...turns].sort((x, y) => x - y);
    return sorted.slice(1).map((turn, i) => turn - sorted[i]);
  };
  return { pace, turns, gaps };
};

describe('SiteClient', () => {
  it('asks the delay apart, as the agent it is given', async () => {
    const { pace, turns, gaps } = recordedPace();
    const site = client({ delayMs: 150, pace });
    const answers = [];
    for (const path of ['/a', '/b', '/c'])
      answers.push(await site.text(at(path), 1024));

    expect(answers.map((a) => a.body)).toEqual([
      'page /a',
      'page /b',
      'page /c',
    ]);
    expect(answers[0]).toMatchObject({
      status: 200,
      type: 'text/html; charset=utf-8',
    });
    expect(asked.map((a) => a.agent)).toEqual(['reader', 'reader', 'reader']);
    expect(turns).toHaveLength(3);
    for (const gap of gaps()) expect(gap).toBeGreaterThanOrEqual(150);
  });

  it('keeps the delay apart from the requests of the clients it shares its pace with', async () => {
    const { pace, turns, gaps } = recordedPace();
    const [a, b] = [
      client({ delayMs: 150, pace }),
      client({ delayMs: 150, pace }),
    ];
    await Promise.all([
      (async () => {
        for (const path of ['/a1', '/a2']) await a.text(at(path), 1024);
      })(),
      (async () => {
        for (const path of ['/b1', '/b2']) await b.text(at(path), 1024);
      })(),
    ]);

    expect(asked).toHaveLength(4);
    expect(turns).toHaveLength(4);
    for (const gap of gaps()) expect(gap).toBeGreaterThanOrEqual(150);
  });

  it("takes its turns at the site's host from its pace, and waits for them till its signal aborts", async () => {
    const calls: string[] = [];
    const pace = new (class extends SitePace {
      take(host: string, gapMs: number) {
        calls.push(`take ${host} ${gapMs}`);
        return Promise.resolve(calls.length > 1 ? 60_000 : 0);
      }
      ended(host: string, gapMs: number) {
        calls.push(`ended ${host} ${gapMs}`);
        return Promise.resolve();
      }
    })();
    const run = new AbortController();
    const site = client({ delayMs: 150, pace, signal: run.signal });
    await site.text(at('/a'), 1024);

    const next = site.text(at('/b'), 1024);
    setTimeout(() => run.abort(new Error('the run is over')), 50);
    await expect(next).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toEqual([
      'take faculty.example.edu 150',
      'ended faculty.example.edu 150',
      'take faculty.example.edu 150',
    ]);
    expect(asked.map((a) => a.path)).toEqual(['/a']);
  });

  // a pace that records what it's asked and answers as it's told
  const recording = (
    answers: {
      take?: () => Promise<number>;
      ended?: () => Promise<void>;
    } = {},
  ) => {
    const calls: string[] = [];
    const pace = new (class extends SitePace {
      take(host: string, gapMs: number) {
        calls.push(`take ${host} ${gapMs}`);
        return answers.take?.() ?? Promise.resolve(0);
      }
      ended(host: string, gapMs: number) {
        calls.push(`ended ${host} ${gapMs}`);
        return answers.ended?.() ?? Promise.resolve();
      }
    })();
    return { pace, calls };
  };
  const never = () => new Promise<never>(() => {});

  it('stops when its signal aborts while its pace never answers, as when Redis is away', async () => {
    for (const answers of [{ take: never }, { ended: never }]) {
      const run = new AbortController();
      const { pace } = recording(answers);
      const site = client({ delayMs: 150, pace, signal: run.signal });
      const asking = site.text(at('/a'), 1024);
      setTimeout(() => run.abort(new Error('the run is over')), 50);
      await expect(asking).rejects.toThrow('the run is over');
    }
  });

  it("fails with its pace's own error, not as the request's, a download's too", async () => {
    const trouble = new Error('redis is away');
    const { pace, calls } = recording({ ended: () => Promise.reject(trouble) });
    const site = client({ delayMs: 150, pace });
    await expect(site.text(at('/a'), 1024)).rejects.toBe(trouble);
    await expect(site.stream(at('/hang.pdf'))).rejects.toBe(trouble);
    expect(calls.filter((c) => c.startsWith('ended'))).toHaveLength(2);
  });

  it("keeps every client of its pace away as long as the site's Retry-After asks, up to 10 minutes", async () => {
    const { pace, calls } = recording();
    const site = client({ delayMs: 150, pace });
    await expect(site.text(at('/busy'), 1024)).rejects.toThrow(
      RateLimitedError,
    );
    await expect(site.text(at('/away-for-now'), 1024)).rejects.toThrow(
      RateLimitedError,
    );
    expect(calls.filter((c) => c.startsWith('ended'))).toEqual([
      'ended faculty.example.edu 120000',
      'ended faculty.example.edu 600000',
    ]);

    // one with no delay of its own backs off too
    const shared = new MemorySitePace();
    await expect(
      client({ pace: shared }).text(at('/busy'), 1024),
    ).rejects.toThrow(RateLimitedError);
    expect(await shared.take('faculty.example.edu', 150)).toBeGreaterThan(
      119_000,
    );
  });

  it('follows a redirect on the site, each hop paced and counted', async () => {
    const { pace, turns, gaps } = recordedPace();
    const site = client({ maxRequests: 3, delayMs: 150, pace });
    const answer = await site.text(at('/hop/1'), 1024);
    expect(answer.url.pathname).toBe('/end');
    expect(asked.map((a) => a.path)).toEqual(['/hop/1', '/hop/0', '/end']);
    expect(turns).toHaveLength(3);
    for (const gap of gaps()) expect(gap).toBeGreaterThanOrEqual(150);
    expect(site.requests).toBe(3);
    await expect(site.text(at('/a'), 1024)).rejects.toThrow(OutOfBudgetError);
  });

  it('asks nothing of another site', async () => {
    await expect(
      client().text(new URL(`${ELSEWHERE}/x`), 1024),
    ).rejects.toThrow(
      new RequestFailedError(new URL(`${ELSEWHERE}/x`), 'on another site'),
    );
    // its origin is the site's, whatever path it was given with
    const site = client({ origin: `${SITE}/courses/` });
    expect((await site.text(at('/a'), 1024)).status).toBe(200);
    expect(elsewhere).toEqual([]);
  });

  it('fails a redirect to another site without asking it, and a long chain', async () => {
    await expect(client().text(at('/away'), 1024)).rejects.toThrow(
      new RequestFailedError(at('/away'), 'redirected to another site'),
    );
    expect(elsewhere).toEqual([]);
    await expect(client().text(at('/hop/9'), 1024)).rejects.toThrow(
      'too many redirects',
    );
  });

  it('asks for an address’s size and date without its body, redirects followed', async () => {
    const site = client();
    expect(await site.head(at('/moved.pdf'))).toEqual({
      status: 200,
      url: at('/notes.pdf'),
      type: 'application/pdf',
      body: null,
      size: 24241,
      modified: new Date('2022-01-25T11:34:03Z'),
    });
    expect(site.requests).toBe(2);
    expect(asked.map((a) => a.path)).toEqual([
      'HEAD /moved.pdf',
      'HEAD /notes.pdf',
    ]);
    // one that says neither
    expect(await site.head(at('/bare'))).toMatchObject({
      size: null,
      modified: null,
    });
  });

  it('reads a limit as a RateLimitedError, with when to come back', async () => {
    const site = client();
    const limited = (path: string) =>
      site.text(at(path), 1024).then(
        () => expect.unreachable(),
        (e: unknown) => e as RateLimitedError,
      );

    const busy = await limited('/busy');
    expect(busy).toBeInstanceOf(RateLimitedError);
    expect(busy.retryAfter).toBe(120);
    expect((await limited('/away-for-now')).retryAfter).toBeGreaterThan(0);
    // a 503 that says nothing of when is an answer like any other
    expect((await site.text(at('/broken'), 1024)).status).toBe(503);
  });

  it('fails a text answer past its limit', async () => {
    await expect(client().text(at('/big'), 1024)).rejects.toThrow(
      RequestFailedError,
    );
  });

  it('gives up on a text request, its body too, past its deadline', async () => {
    await expect(
      client({ deadlineMs: 100 }).text(at('/slow'), 1024),
    ).rejects.toThrow('/slow');
  });

  it('cuts a download that sends nothing for too long, as one failed file', async () => {
    const { body } = await client({ idleMs: 200 }).stream(at('/hang.pdf'));
    await expect(text(body)).rejects.toThrow('no data for');
  });

  it('asks nothing once its signal aborts, and fails a download under way', async () => {
    const run = new AbortController();
    const site = client({ signal: run.signal });
    const { body } = await site.stream(at('/hang.pdf'));
    run.abort(new Error('the run is over'));
    await expect(text(body)).rejects.toThrow();
    await expect(site.text(at('/a'), 1024)).rejects.toThrow('the run is over');
    expect(asked.map((a) => a.path)).toEqual(['/hang.pdf']);
  });

  describe('robots()', () => {
    it('disallows what robots.txt disallows to its agent', async () => {
      robots =
        'User-agent: reader\nDisallow: /private/\n\nUser-agent: *\nDisallow: /';
      const rules = await client().robots();
      expect(rules.allowed(at('/private/a'))).toBe(false);
      expect(rules.allowed(at('/courses/a'))).toBe(true);
    });

    it('allows everything when there is none', async () => {
      const rules = await client().robots();
      expect(rules.allowed(at('/anything'))).toBe(true);
    });

    it('fails on any other answer, saying which', async () => {
      robots = 503;
      await expect(client().robots()).rejects.toThrow(
        new RobotsUnreadableError('robots.txt: the site answered 503', 503),
      );
      await expect(client().robots()).rejects.toMatchObject({ status: 503 });
    });

    it("waits as long as the site's crawl-delay asks, when it is more than its own, up to 30 s", async () => {
      robots = 'User-agent: *\nCrawl-delay: 0.3';
      const long = recordedPace();
      const site = client({ delayMs: 100, pace: long.pace });
      await site.robots();
      await site.text(at('/a'), 1024);
      expect(long.turns).toHaveLength(2);
      expect(long.gaps()[0]).toBeGreaterThanOrEqual(300);

      // a shorter one leaves its own
      robots = 'User-agent: *\nCrawl-delay: 0.05';
      const short = recordedPace();
      const own = client({ delayMs: 200, pace: short.pace });
      await own.robots();
      await own.text(at('/a'), 1024);
      expect(short.turns).toHaveLength(2);
      expect(short.gaps()[0]).toBeGreaterThanOrEqual(200);

      robots = 'User-agent: *\nCrawl-delay: 3600';
      const capped = client();
      await capped.robots();
      expect(Reflect.get(capped, 'delayMs')).toBe(30_000);
    });
  });
});
