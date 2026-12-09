import { expect } from 'vitest';
import type { Json } from '@app/kernel';
import type { RunItem, RunPort } from '../connector.js';
import { HubRefusedError } from '../errors.js';
import { FakeHub, type Trust } from './fake-hub.js';

// The rules of what a run writes (connectors-v3.md, sections 4, 5 and 7;
// plan step 5), as one table of cases over a driver: FakeHub runs it in its
// own spec, and the hub's run writer runs the same table on its fakes and on
// Postgres, so the two can't drift apart.

export interface DriverLink {
  key: string;
  parent?: string;
  contentId?: string;
  // the sha256 of its bytes, when the hub has them
  hash?: string;
}

export interface WriterDriver {
  // A new connection of a connector, owned by a new person. Connections of
  // one trusted connector share its space; a personal one's has its own
  connection(options?: {
    connector?: string;
    trust?: Trust;
    topType?: string;
  }): Promise<string>;
  // a run of it, leased
  open(connectionId: string): Promise<RunPort>;
  // what the connection's owner sees through it: its links and its sets'
  view(connectionId: string): Promise<DriverLink[]>;
  status(connectionId: string): Promise<'active' | 'rejected'>;
  state(connectionId: string): Promise<Json | null>;
  advance(ms: number): Promise<void>;
}

export interface WriterCase {
  name: string;
  run(driver: WriterDriver): Promise<void>;
}

const MINUTE = 60_000;

const course = (key: string): RunItem => ({ key, type: 'course' });
const under = (parent: string, key: string, contentId?: string): RunItem => ({
  key,
  parent,
  type: 'file',
  ...(contentId && { contentId }),
});

const keys = async (driver: WriterDriver, connection: string) =>
  (await driver.view(connection)).map((l) => l.key).sort();

const bytes = (text: string) => new TextEncoder().encode(text);

const finish = (run: RunPort, partial = false, state: Json | null = null) =>
  run.finish({ state, partial });

async function refusal(call: Promise<unknown>) {
  const error = await call.then(
    () => expect.unreachable('the hub took it'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HubRefusedError);
  return (error as HubRefusedError).reason;
}

export const writerCases: WriterCase[] = [
  {
    name: 'a run links what it sends, a parent before its children',
    async run(d) {
      const c = await d.connection();
      const run = await d.open(c);
      await run.upsert([course('s/c1'), under('s/c1', 's/f1')]);
      await finish(run);
      expect(await d.view(c)).toEqual([
        expect.objectContaining({ key: 's/c1' }),
        expect.objectContaining({ key: 's/f1', parent: 's/c1' }),
      ]);
    },
  },
  {
    name: 'a parent never sent is UNKNOWN_PARENT, a thing without key or type INVALID_ITEM',
    async run(d) {
      const c = await d.connection();
      const run = await d.open(c);
      expect(await refusal(run.upsert([under('s/none', 's/f')]))).toBe(
        'UNKNOWN_PARENT',
      );
      expect(await refusal(run.upsert([{ key: 's/x', type: '' }]))).toBe(
        'INVALID_ITEM',
      );
      expect(await refusal(run.upsert([{ key: '', type: 'file' }]))).toBe(
        'INVALID_ITEM',
      );
    },
  },
  {
    name: 'Complete closes what the run did not confirm under the scope, with its children',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([
        course('s/c1'),
        under('s/c1', 's/post'),
        under('s/post', 's/attachment'),
        under('s/c1', 's/kept'),
        course('s/c2'),
        under('s/c2', 's/other'),
      ]);
      await finish(first);
      const second = await d.open(c);
      await second.upsert([course('s/c1'), under('s/c1', 's/kept')]);
      await second.complete('s/c1');
      await finish(second);
      expect(await keys(d, c)).toEqual(['s/c1', 's/c2', 's/kept', 's/other']);
    },
  },
  {
    name: 'Complete of the empty scope is of the whole connection',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([course('s/c1'), course('s/c2')]);
      await finish(first);
      const second = await d.open(c);
      await second.upsert([course('s/c2')]);
      await second.complete('');
      await finish(second);
      expect(await keys(d, c)).toEqual(['s/c2']);
    },
  },
  {
    name: 'a partial run ignores its Complete',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([course('s/c1'), under('s/c1', 's/f1')]);
      await finish(first);
      const second = await d.open(c);
      await second.upsert([course('s/c1')]);
      await second.complete('s/c1');
      await finish(second, true);
      expect(await keys(d, c)).toEqual(['s/c1', 's/f1']);
    },
  },
  {
    name: 'Remove closes the thing and what is under it',
    async run(d) {
      const c = await d.connection();
      const run = await d.open(c);
      await run.upsert([
        course('s/c1'),
        under('s/c1', 's/post'),
        under('s/post', 's/attachment'),
      ]);
      await run.remove(['s/post']);
      await finish(run);
      expect(await keys(d, c)).toEqual(['s/c1']);
    },
  },
  {
    name: 'a run writes only its own connection',
    async run(d) {
      const a = await d.connection();
      const b = await d.connection();
      const runA = await d.open(a);
      await runA.upsert([course('s/c1'), under('s/c1', 's/f1')]);
      await finish(runA);
      const runB = await d.open(b);
      await runB.upsert([course('s/c1')]);
      await runB.complete('s/c1');
      await runB.remove(['s/f1']);
      await finish(runB);
      expect(await keys(d, a)).toEqual(['s/c1', 's/f1']);
      expect(await keys(d, b)).toEqual(['s/c1']);
    },
  },
  {
    name: 'Have: missing leases the content, another run sees it downloading, then have',
    async run(d) {
      const a = await d.connection();
      const b = await d.connection();
      const runA = await d.open(a);
      const runB = await d.open(b);
      await runA.upsert([course('s/c'), under('s/c', 's/f', 'id1')]);
      await runB.upsert([course('s/c'), under('s/c', 's/f', 'id1')]);
      expect((await runA.have(['id1'])).get('id1')).toBe('missing');
      expect((await runB.have(['id1'])).get('id1')).toBe('downloading');
      await runA.putBlob('id1', bytes('one'));
      expect((await runB.have(['id1'])).get('id1')).toBe('have');
      await finish(runA);
      await finish(runB);
      const [, file] = await d.view(b);
      expect(file.hash).toMatch(/^[0-9a-f]{64}$/);
    },
  },
  {
    name: 'a lease whose run died is missing again after 10 minutes',
    async run(d) {
      const a = await d.connection();
      const b = await d.connection();
      const runA = await d.open(a);
      await runA.upsert([course('s/c'), under('s/c', 's/f', 'id2')]);
      expect((await runA.have(['id2'])).get('id2')).toBe('missing');
      await d.advance(9 * MINUTE);
      const runB = await d.open(b);
      await runB.upsert([course('s/c'), under('s/c', 's/f', 'id2')]);
      expect((await runB.have(['id2'])).get('id2')).toBe('downloading');
      await d.advance(2 * MINUTE);
      expect((await runB.have(['id2'])).get('id2')).toBe('missing');
    },
  },
  {
    name: 'a personal connector always hears missing, and its bytes stay in its space',
    async run(d) {
      const shared = await d.connection();
      const own = await d.connection({ connector: 'mine', trust: 'personal' });
      const other = await d.connection({
        connector: 'mine',
        trust: 'personal',
      });
      const runShared = await d.open(shared);
      await runShared.upsert([course('s/c'), under('s/c', 's/f', 'id3')]);
      await runShared.putBlob('id3', bytes('shared'));
      await finish(runShared);
      const runOwn = await d.open(own);
      await runOwn.upsert([course('s/c'), under('s/c', 's/f', 'id3')]);
      expect((await runOwn.have(['id3'])).get('id3')).toBe('missing');
      await runOwn.putBlob('id3', bytes('mine'));
      await finish(runOwn);
      const runOther = await d.open(other);
      await runOther.upsert([course('s/c'), under('s/c', 's/f', 'id3')]);
      expect((await runOther.have(['id3'])).get('id3')).toBe('missing');
      await finish(runOther);
      const hash = async (c: string) =>
        (await d.view(c)).find((l) => l.key === 's/f')?.hash;
      expect(await hash(own)).not.toBe(await hash(shared));
      expect(await hash(other)).toBeUndefined();
    },
  },
  {
    name: 'a set the hub does not know is kept only after a whole run',
    async run(d) {
      const a = await d.connection();
      const partial = await d.open(a);
      expect(await partial.haveSet('commit1')).toBe(false);
      await partial.upsert([course('s/repo'), under('s/repo', 's/f1', 'o1')]);
      await partial.useSet('s/repo', 'commit1');
      await finish(partial, true);
      const b = await d.connection();
      const check = await d.open(b);
      expect(await check.haveSet('commit1')).toBe(false);
      await finish(check);
      const whole = await d.open(a);
      await whole.upsert([course('s/repo'), under('s/repo', 's/f1', 'o1')]);
      await whole.useSet('s/repo', 'commit1');
      await finish(whole);
      const again = await d.open(b);
      expect(await again.haveSet('commit1')).toBe(true);
      await again.upsert([course('s/repo')]);
      await again.useSet('s/repo', 'commit1');
      await finish(again);
      expect(await keys(d, b)).toEqual(['s/f1', 's/repo']);
    },
  },
  {
    name: 'UseSet replaces the set the scope had: what a new commit dropped goes',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([
        course('s/repo'),
        under('s/repo', 's/a'),
        under('s/repo', 's/b'),
      ]);
      await first.useSet('s/repo', 'commit1');
      await finish(first);
      const second = await d.open(c);
      await second.upsert([course('s/repo'), under('s/repo', 's/a')]);
      await second.useSet('s/repo', 'commit2');
      await finish(second);
      expect(await keys(d, c)).toEqual(['s/a', 's/repo']);
    },
  },
  {
    name: 'a personal connector never hears of a set',
    async run(d) {
      const a = await d.connection({ connector: 'mine', trust: 'personal' });
      const first = await d.open(a);
      await first.upsert([course('s/repo'), under('s/repo', 's/a')]);
      await first.useSet('s/repo', 'commit1');
      await finish(first);
      const second = await d.open(a);
      expect(await second.haveSet('commit1')).toBe(false);
    },
  },
  {
    name: 'not_found or forbidden from a trusted connector closes the scope now',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([
        course('s/c1'),
        under('s/c1', 's/f1'),
        course('s/c2'),
      ]);
      await finish(first);
      const second = await d.open(c);
      await second.fail({ scope: 's/c1', kind: 'forbidden' });
      expect(await keys(d, c)).toEqual(['s/c2']);
    },
  },
  {
    name: 'down and rate_limited keep access; auth rejects the connection',
    async run(d) {
      const c = await d.connection();
      const first = await d.open(c);
      await first.upsert([course('s/c1')]);
      await finish(first);
      const second = await d.open(c);
      await second.fail({ scope: 's/c1', kind: 'down' });
      await second.fail({ scope: '', kind: 'rate_limited', retryAfter: 60 });
      await finish(second, true);
      expect(await keys(d, c)).toEqual(['s/c1']);
      expect(await d.status(c)).toBe('active');
      await d.advance(MINUTE);
      const third = await d.open(c);
      await third.fail({ scope: '', kind: 'auth' });
      expect(await d.status(c)).toBe('rejected');
    },
  },
  {
    name: 'Finish saves the state, up to 64 KiB',
    async run(d) {
      const c = await d.connection();
      const run = await d.open(c);
      expect(
        await refusal(
          run.finish({ state: 'x'.repeat(65 * 1024), partial: false }),
        ),
      ).toBe('STATE_TOO_LARGE');
      await finish(run, false, { cursor: 7 });
      expect(await d.state(c)).toEqual({ cursor: 7 });
    },
  },
  {
    name: 'a finished run is lost: its calls are refused',
    async run(d) {
      const c = await d.connection();
      const run = await d.open(c);
      await finish(run);
      expect(await refusal(run.upsert([course('s/c1')]))).toBe('RUN_LOST');
    },
  },
];

// FakeHub as a driver of the table
export function fakeHubDriver(hub = new FakeHub()): WriterDriver {
  let people = 0;
  return {
    async connection(options = {}) {
      const connector = options.connector ?? 'shared';
      hub.connector(connector, {
        trust: options.trust ?? 'trusted',
        topType: options.topType ?? 'course',
      });
      const user = `u${++people}`;
      hub.user(user);
      return hub.connect({ connector, owner: { user } });
    },
    async open(connectionId) {
      return hub.port(hub.openRun(connectionId).token);
    },
    async view(connectionId) {
      return hub
        .links(connectionId)
        .map(({ key, parent, contentId, hash }) => ({
          key,
          ...(parent && { parent }),
          ...(contentId && { contentId }),
          ...(hash && { hash }),
        }))
        .sort((a, b) => a.key.localeCompare(b.key));
    },
    async status(connectionId) {
      return hub.connection(connectionId).status;
    },
    async state(connectionId) {
      return hub.connection(connectionId).state;
    },
    async advance(ms) {
      hub.advance(ms);
    },
  };
}
