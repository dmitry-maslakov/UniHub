import { AxiosError, AxiosHeaders } from 'axios';
import { stableHash } from '@app/connector-kit';
import type {
  ConnectsSource,
  ContentState,
  RunItem,
  RunPort,
} from './connector.js';
import {
  HubRefusedError,
  RateLimitedError,
  SourceAuthError,
  SourceDownError,
  SourceNotFoundError,
} from './errors.js';
import { RunContext, runConnector, verdictOf } from './run.js';
import { OutOfBudgetError, RequestFailedError } from './site-client.js';

// a port that records the calls a run makes, in order
function recording(
  have: Record<string, ContentState> = {},
  known: string[] = [],
) {
  const calls: [string, ...unknown[]][] = [];
  const port: RunPort = {
    upsert: async (items) =>
      void calls.push(['upsert', items.map((i) => i.key)]),
    remove: async (keys) => void calls.push(['remove', keys]),
    complete: async (scope) => void calls.push(['complete', scope]),
    have: async (ids) => {
      calls.push(['have', ids]);
      return new Map(ids.map((id) => [id, have[id] ?? 'missing']));
    },
    putBlob: async (id, data) => {
      calls.push(['putBlob', id, Buffer.from(data as Uint8Array).toString()]);
      return 'sha';
    },
    haveSet: async (id) => {
      calls.push(['haveSet', id]);
      return known.includes(id);
    },
    useSet: async (scope, id) => void calls.push(['useSet', scope, id]),
    fail: async (input) => void calls.push(['fail', input.scope, input.kind]),
    finish: async (input) =>
      void calls.push(['finish', input.partial, input.state, input.expected]),
  };
  return { calls, port };
}

const connection = {
  id: 'c1',
  kind: 'token',
  settings: {},
  secrets: {},
  state: { at: 1 },
};

const runOn = (
  port: RunPort,
  batch = 2,
  signal = new AbortController().signal,
) => new RunContext(connection, port, signal, { batch });

const item = (key: string, parent?: string, contentId?: string): RunItem => ({
  key,
  type: 'file',
  ...(parent && { parent }),
  ...(contentId && { contentId }),
});

describe('RunContext', () => {
  it('sends things in batches, in order, before any other call', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await run.upsert(item('a'), item('b'), item('c'));
    await run.upsert(item('d'));
    await run.remove(['x']);
    expect(calls).toEqual([
      ['upsert', ['a', 'b', 'c']],
      ['upsert', ['d']],
      ['remove', ['x']],
    ]);
  });

  it('completes a scope whose list went through', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    expect(
      await run.scope('s', async () =>
        run.upsert(item('s/a', 's')).then(() => 7),
      ),
    ).toBe(7);
    expect(calls).toEqual([
      ['upsert', ['s/a']],
      ['complete', 's'],
    ]);
  });

  it('tells a source error of a scope with Fail, completes neither it nor the scopes it is in, and goes on', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await run.scope('', async () => {
      await run.scope('c1', async () => {
        throw new SourceNotFoundError('gone');
      });
      await run.scope('c2', async () => undefined);
    });
    expect(calls).toEqual([
      ['fail', 'c1', 'not_found'],
      ['complete', 'c2'],
    ]);
  });

  it('ends the run on a rejected token or a rate limit, told once', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    const connector: ConnectsSource = {
      configure: vi.fn(),
      sync: async (r) => {
        await r.scope('c1', async () => {
          throw new SourceAuthError('no');
        });
        await r.scope('c2', async () => undefined);
      },
    };
    await runConnector(connector, run);
    expect(calls).toEqual([
      ['fail', 'c1', 'auth'],
      ['finish', true, { at: 1 }, stableHash({ at: 1 })],
    ]);
  });

  it('makes the run partial when it ran out of requests, so no Complete counts', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await run.scope('c1', async () => {
      throw new OutOfBudgetError();
    });
    await run.scope('c2', async () => undefined);
    await run.finish();
    expect(run.partial).toBe(true);
    expect(calls).toEqual([['finish', true, { at: 1 }, stableHash({ at: 1 })]]);
  });

  it('does not complete a scope that failed inside, by a call or by marking partial', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await run.scope('a', () => run.fail('a/x', 'forbidden'));
    await run.scope('b', async () => run.markPartial());
    expect(calls).toEqual([['fail', 'a/x', 'forbidden']]);
  });

  it('lets an error that says nothing of the source go up, the scope left incomplete', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await expect(
      run.scope('a', async () => {
        throw new TypeError('bug');
      }),
    ).rejects.toThrow('bug');
    expect(calls).toEqual([]);
  });

  it('sends bytes only of the contents the hub lacks', async () => {
    const { calls, port } = recording({ had: 'have', going: 'downloading' });
    const run = runOn(port, 10);
    const fetch = vi.fn(async (i: RunItem) => Buffer.from(`bytes of ${i.key}`));
    const outcomes = await run.contents(
      [
        item('a', undefined, 'had'),
        item('b', undefined, 'going'),
        item('c', undefined, 'new'),
        item('d'),
        item('e', undefined, 'new'),
      ],
      fetch,
    );
    expect(outcomes).toEqual(['have', 'downloading', 'sent', 'none', 'sent']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      ['upsert', ['a', 'b', 'c', 'd', 'e']],
      ['have', ['had', 'going', 'new']],
      ['putBlob', 'new', 'bytes of c'],
    ]);
  });

  it('uses a set the hub knows, and builds one it does not', async () => {
    const { calls, port } = recording({}, ['known']);
    const run = runOn(port);
    const build = vi.fn(() => run.upsert(item('r/a', 'r')));
    expect(await run.set('r', 'known', build)).toBe('known');
    expect(build).not.toHaveBeenCalled();
    expect(await run.set('r', 'new', build)).toBe('built');
    expect(calls).toEqual([
      ['haveSet', 'known'],
      ['useSet', 'r', 'known'],
      ['haveSet', 'new'],
      ['upsert', ['r/a']],
      ['useSet', 'r', 'new'],
    ]);
  });

  it('finishes with the state the connector left, and the hash of the one it began with', async () => {
    const { calls, port } = recording();
    const run = runOn(port);
    await runConnector(
      {
        configure: vi.fn(),
        sync: async (r) => {
          r.state = { at: 2 };
        },
      },
      run,
    );
    expect(calls).toEqual([
      ['finish', false, { at: 2 }, stableHash({ at: 1 })],
    ]);
  });

  it('fails the whole connection on a source error out of sync, and rethrows any other once finished', async () => {
    const down = recording();
    await runConnector(
      {
        configure: vi.fn(),
        sync: async () => Promise.reject(new SourceDownError('away')),
      },
      runOn(down.port),
    );
    expect(down.calls.map((c) => c.slice(0, 3))).toEqual([
      ['fail', '', 'down'],
      ['finish', true, { at: 1 }],
    ]);
    const bug = recording();
    await expect(
      runConnector(
        {
          configure: vi.fn(),
          sync: async () => Promise.reject(new Error('bug')),
        },
        runOn(bug.port),
      ),
    ).rejects.toThrow('bug');
    expect(bug.calls.map((c) => c[0])).toEqual(['finish']);
  });

  it('leaves a run whose signal aborted unfinished, and calls nothing after', async () => {
    const { calls, port } = recording();
    const stop = new AbortController();
    const run = runOn(port, 10, stop.signal);
    await expect(
      runConnector(
        {
          configure: vi.fn(),
          sync: async (r) => {
            stop.abort();
            await r.upsert(item('a'));
          },
        },
        run,
      ),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('rejects the call that sent a batch the hub refused', async () => {
    const { port } = recording();
    port.upsert = async () => {
      throw new HubRefusedError('UNKNOWN_PARENT', 'x');
    };
    const run = runOn(port, 1);
    await expect(run.upsert(item('a', 'nowhere'))).rejects.toMatchObject({
      reason: 'UNKNOWN_PARENT',
    });
  });
});

describe('verdictOf', () => {
  const answered = (status: number, headers: Record<string, string> = {}) =>
    new AxiosError(
      'failed',
      'ERR',
      { headers: new AxiosHeaders(), url: '/api/v1/courses?access_token=x' },
      null,
      {
        status,
        statusText: '',
        headers,
        config: { headers: new AxiosHeaders() },
        data: null,
      },
    );

  it("reads a source's answer in the contract's words", () => {
    expect(verdictOf(answered(401))).toMatchObject({ kind: 'auth' });
    expect(verdictOf(answered(403))).toMatchObject({ kind: 'forbidden' });
    expect(verdictOf(answered(404))).toMatchObject({ kind: 'not_found' });
    expect(verdictOf(answered(410))).toMatchObject({ kind: 'not_found' });
    expect(verdictOf(answered(429, { 'retry-after': '30' }))).toEqual({
      kind: 'rate_limited',
      retryAfter: 30,
      message: '/api/v1/courses: 429',
    });
    expect(verdictOf(answered(502))).toMatchObject({ kind: 'down' });
    expect(verdictOf(answered(400))).toBeUndefined();
    expect(verdictOf(new AxiosError('reset', 'ECONNRESET'))).toMatchObject({
      kind: 'down',
    });
  });

  it("reads the sdk's own errors", () => {
    expect(verdictOf(new RateLimitedError(5))).toMatchObject({
      kind: 'rate_limited',
      retryAfter: 5,
    });
    expect(
      verdictOf(
        new RequestFailedError(new URL('https://x.example/p?q'), 'timeout'),
      ),
    ).toEqual({
      kind: 'down',
      message: '/p: timeout',
    });
    expect(verdictOf(new OutOfBudgetError())).toBe('partial');
    expect(verdictOf(new Error('bug'))).toBeUndefined();
  });
});
