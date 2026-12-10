import { Readable } from 'node:stream';
import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import { BlobStore } from '../../storage/contracts.js';
import { catalogConfig } from '../catalog.config.js';
import { CONTENT_REFERENCED, TEXT_REFERENCED } from '../domain/events.js';
import type { ItemInput } from '../domain/run/item.js';
import { LEASE_MS, RENEW_MS } from '../domain/run/lease.js';
import type { RunCtx } from '../domain/run/run-ctx.js';
import { RunStore } from '../domain/run/run.store.js';
import { RunWriter } from './run-writer.js';
import {
  InMemoryConnections,
  InMemoryRunLog,
  InMemoryRunStore,
} from './run-writer.fakes.js';
import { ConnectionFacts, RunLog } from './run.ports.js';

const quotas = { personalMaxItems: 5, personalMaxBytes: 100 };

async function setup() {
  const store = new InMemoryRunStore();
  const connections = new InMemoryConnections();
  const log = new InMemoryRunLog();
  const blobs = new InMemoryBlobs({ maxBytes: 1000 });
  const module = await Test.createTestingModule({
    imports: [
      ClsModule.forRoot({
        plugins: [
          new ClsPluginTransactional({
            adapter: new NoOpTransactionalAdapter({
              tx: {},
              disableWarning: true,
            }),
          }),
        ],
      }),
    ],
    providers: [
      RunWriter,
      { provide: RunStore, useValue: store },
      { provide: ConnectionFacts, useValue: connections },
      { provide: RunLog, useValue: log },
      { provide: BlobStore, useValue: blobs },
      { provide: catalogConfig.KEY, useValue: quotas },
    ],
  }).compile();
  await module.init();
  return { writer: module.get(RunWriter), store, connections, log, blobs };
}

let runs = 0;
// a run of a trusted connection of connector `canvas`, or a personal one
const runOf = (connectionId: string, trusted = true): RunCtx => ({
  runId: `run-${++runs}`,
  connectionId,
  space: trusted ? 'canvas' : `p:${connectionId}`,
  trusted,
  topType: 'course',
});

const course: ItemInput = { key: 'c1', type: 'course', title: 'Course 1' };
const tab: ItemInput = { key: 'c1/files', parent: 'c1', type: 'tab' };
const file = (n: number, parent = 'c1/files', at = 'v1'): ItemInput => ({
  key: `f${n}`,
  parent,
  type: 'file',
  title: `f${n}.pdf`,
  contentId: `f${n}@${at}`,
});

const bytes = (text: string) => Readable.from([Buffer.from(text)]);

afterEach(() => vi.useRealTimers());

describe('RunWriter.upsert', () => {
  it('tells the outbox of a text the first time a link names it', async () => {
    const { writer, store } = await setup();
    await writer.upsert(runOf('A'), [course, { ...tab, text: 'hello' }]);
    await writer.upsert(runOf('B'), [course, { ...tab, text: 'hello' }]);
    expect(store.events).toEqual([
      { topic: TEXT_REFERENCED, payload: { hash: sha256('hello') } },
    ]);
  });

  it('links a connection to items by key, the same item for another', async () => {
    const { writer, store } = await setup();
    const a = runOf('A');
    const b = runOf('B');
    await writer.upsert(a, [course, tab, { ...file(1), text: 'hello' }]);
    await writer.upsert(b, [{ ...course, title: 'Course 1 (B)' }]);

    const linksA = store.linksOf('A');
    expect([...linksA.keys()]).toEqual(['c1', 'c1/files', 'f1']);
    // one item, two links, each with what its connection sees
    expect(store.linksOf('B').get('c1')!.itemId).toBe(linksA.get('c1')!.itemId);
    expect(store.linksOf('B').get('c1')!.title).toBe('Course 1 (B)');
    const f1 = linksA.get('f1')!;
    expect(f1.parentId).toBe(linksA.get('c1/files')!.itemId);
    // rooted at the course, the course at itself
    expect(f1.rootId).toBe(linksA.get('c1')!.itemId);
    expect(linksA.get('c1')!.rootId).toBe(linksA.get('c1')!.itemId);
    expect(store.texts.get(f1.textHash!)).toBe('hello');
    expect(store.refs.find((r) => r.id === f1.contentRefId)).toMatchObject({
      space: 'canvas',
      contentId: 'f1@v1',
      hash: null,
    });
  });

  it('counts what a run upserts', async () => {
    const { writer, log } = await setup();
    const a = runOf('A');
    await writer.upsert(a, [course, tab]);
    await writer.upsert(a, [file(1)]);
    expect(log.counts.get(a.runId)!.upserts).toBe(3);
  });

  it('takes a parent from earlier in the batch or a run before, no other', async () => {
    const { writer, store } = await setup();
    await writer.upsert(runOf('A'), [course]);
    await writer.upsert(runOf('A'), [tab, file(1)]);
    expect(store.linksOf('A').size).toBe(3);

    // later in the batch
    await expect(
      writer.upsert(runOf('A'), [file(2, 'c2'), { ...course, key: 'c2' }]),
    ).rejects.toMatchObject({ reason: 'UNKNOWN_PARENT' });
    // another connection's: the item is there, but not as B sees it
    await expect(writer.upsert(runOf('B'), [tab])).rejects.toMatchObject({
      reason: 'UNKNOWN_PARENT',
    });
    expect(store.linksOf('B').size).toBe(0);
  });

  it('refuses a batch that is not the contract', async () => {
    const { writer } = await setup();
    for (const batch of [
      [course, course],
      [{ ...course, type: '' }],
      [{ ...course, parent: 'c1' }],
      [{ ...course, size: -1 }],
      [{ ...course, contentId: '' }],
      Array.from({ length: 501 }, (_, i) => ({ ...course, key: `c${i}` })),
    ])
      await expect(writer.upsert(runOf('A'), batch)).rejects.toMatchObject({
        reason: 'INVALID_ITEM',
      });
  });

  it('confirms a new link now and leaves an old one to Complete', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01') });
    const { writer, store } = await setup();
    await writer.upsert(runOf('A'), [course]);
    vi.setSystemTime(new Date('2026-01-10'));
    await writer.upsert(runOf('A'), [{ ...course, title: 'renamed' }]);
    expect(store.linksOf('A').get('c1')).toMatchObject({
      title: 'renamed',
      confirmedAt: new Date('2026-01-01'),
    });
  });

  it('keeps a personal connection to its quota of items', async () => {
    const { writer, store } = await setup();
    const p = runOf('P', false);
    await writer.upsert(p, [course, tab, file(1), file(2), file(3)]);
    // sent again, nothing new
    await writer.upsert(p, [file(1)]);
    await expect(writer.upsert(p, [file(4)])).rejects.toMatchObject({
      reason: 'QUOTA',
    });
    expect(store.linksOf('P').size).toBe(5);
    // one taken away frees its place
    await writer.remove(p, ['f1']);
    await writer.upsert(p, [file(4)]);
    expect(store.linksOf('P').size).toBe(5);
    // a trusted one has none
    await writer.upsert(runOf('A'), [
      course,
      tab,
      ...[1, 2, 3, 4].map((n) => file(n)),
    ]);
    expect(store.linksOf('A').size).toBe(6);
  });
});

describe('RunWriter.remove', () => {
  it("takes the connection's links of the items and what's under them", async () => {
    const { writer, store } = await setup();
    await writer.upsert(runOf('A'), [course, tab, file(1)]);
    await writer.upsert(runOf('B'), [course, tab, file(1)]);
    await writer.remove(runOf('A'), ['c1/files', 'unknown']);
    expect([...store.linksOf('A').keys()]).toEqual(['c1']);
    expect(store.linksOf('B').size).toBe(3);
  });
});

describe('Complete (§7)', () => {
  // A sent c1 with its files tab and files 1 and 2 before
  async function sent() {
    const at = await setup();
    await at.writer.upsert(runOf('A'), [course, tab, file(1), file(2)]);
    return at;
  }

  it("takes what the run didn't confirm under the scope at Finish", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01') });
    const { writer, store } = await sent();
    vi.setSystemTime(new Date('2026-01-05'));
    const run = runOf('A');
    await writer.upsert(run, [file(1)]);
    await writer.complete(run, 'c1/files');
    // not before Finish
    expect(store.linksOf('A').has('f2')).toBe(true);
    await writer.finish(run, { state: {} });
    expect([...store.linksOf('A').keys()]).toEqual(['c1', 'c1/files', 'f1']);
    // what it listed is confirmed by the complete listing
    expect(store.linksOf('A').get('f1')!.confirmedAt).toEqual(
      new Date('2026-01-05'),
    );
    expect(store.linksOf('A').get('c1')!.confirmedAt).toEqual(
      new Date('2026-01-01'),
    );
  });

  it('takes what is under what goes', async () => {
    const { writer, store } = await sent();
    const run = runOf('A');
    await writer.upsert(run, [course]);
    await writer.complete(run, 'c1');
    await writer.finish(run, { state: {} });
    expect([...store.linksOf('A').keys()]).toEqual(['c1']);
  });

  it("'' is the connection's top", async () => {
    const { writer, store } = await sent();
    const run = runOf('A');
    await writer.upsert(run, [{ ...course, key: 'c2' }]);
    await writer.complete(run, '');
    await writer.finish(run, { state: {} });
    expect([...store.linksOf('A').keys()]).toEqual(['c2']);
  });

  it('is ignored for a partial run', async () => {
    const { writer, store } = await sent();
    const run = runOf('A');
    await writer.complete(run, '');
    await writer.finish(run, { state: {}, partial: true });
    expect(store.linksOf('A').size).toBe(4);
    expect(store.pending.size).toBe(0);
  });

  it("touches no other connection's links", async () => {
    const { writer, store } = await sent();
    await writer.upsert(runOf('B'), [course, tab, file(2)]);
    const run = runOf('A');
    await writer.complete(run, '');
    await writer.finish(run, { state: {} });
    expect(store.linksOf('A').size).toBe(0);
    expect(store.linksOf('B').size).toBe(3);
  });

  it('of an unknown scope changes nothing', async () => {
    const { writer, store } = await sent();
    const run = runOf('A');
    await writer.complete(run, 'nowhere');
    await writer.finish(run, { state: {} });
    expect(store.linksOf('A').size).toBe(4);
  });
});

describe('Fail (§7)', () => {
  async function sent() {
    const at = await setup();
    await at.writer.upsert(runOf('A'), [
      course,
      tab,
      file(1),
      { ...course, key: 'c2' },
    ]);
    return at;
  }

  it('not found or forbidden from a trusted connector closes the scope at once', async () => {
    const { writer, store, connections, log } = await sent();
    const run = runOf('A');
    await writer.fail(run, { scope: 'c1', code: 'not_found' });
    expect([...store.linksOf('A').keys()]).toEqual(['c2']);
    expect(connections.epochs.get('A')).toBe(1);
    expect(log.failures).toEqual([
      expect.objectContaining({
        runId: run.runId,
        scope: 'c1',
        code: 'not_found',
      }),
    ]);
    await writer.fail(runOf('A'), { scope: '', code: 'forbidden' });
    expect(store.linksOf('A').size).toBe(0);
  });

  it('from a personal connector closes nothing', async () => {
    const { writer, store } = await setup();
    const p = runOf('P', false);
    await writer.upsert(p, [course]);
    await writer.fail(p, { scope: 'c1', code: 'forbidden' });
    expect(store.linksOf('P').size).toBe(1);
  });

  it('auth rejects the connection', async () => {
    const { writer, store, connections } = await sent();
    await writer.fail(runOf('A'), { scope: '', code: 'auth' });
    expect(connections.rejected.has('A')).toBe(true);
    // the access predicate keeps a rejected connection's links unread
    expect(store.linksOf('A').size).toBe(4);
  });

  it('down or rate limited keeps access, the next try after retryAfter', async () => {
    const { writer, store, connections, log } = await sent();
    const retryAfter = new Date('2026-02-01');
    await writer.fail(runOf('A'), {
      scope: '',
      code: 'rate_limited',
      retryAfter,
    });
    await writer.fail(runOf('A'), { scope: 'c1', code: 'down' });
    expect(store.linksOf('A').size).toBe(4);
    expect(connections.rejected.size).toBe(0);
    expect(log.failures[0]).toMatchObject({ retryAfter });
  });

  it('keeps a message short', async () => {
    const { writer, log } = await setup();
    await writer.fail(runOf('A'), {
      scope: '',
      code: 'down',
      message: 'x'.repeat(5000),
    });
    expect(log.failures[0].message).toHaveLength(1000);
  });
});

describe('Have and PutBlob (§4)', () => {
  it('answers missing to the first run, downloading to others while it holds', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T10:00') });
    const { writer } = await setup();
    const a = runOf('A');
    const b = runOf('B');
    expect(await writer.have(a, ['x@1'])).toEqual([
      { contentId: 'x@1', state: 'missing' },
    ]);
    // its own lease, asked again
    expect((await writer.have(a, ['x@1']))[0].state).toBe('missing');
    expect((await writer.have(b, ['x@1']))[0].state).toBe('downloading');
    // the downloader died: in 10 minutes it's missing again
    vi.setSystemTime(Date.now() + LEASE_MS);
    expect((await writer.have(b, ['x@1']))[0].state).toBe('missing');
    expect((await writer.have(a, ['x@1']))[0].state).toBe('downloading');
  });

  it('answers have once the bytes are in, and tells the outbox once', async () => {
    const { writer, store, log, blobs } = await setup();
    const a = runOf('A');
    await writer.have(a, ['x@1']);
    expect(await writer.putBlob(a, 'x@1', bytes('pdf'), sha256('pdf'))).toEqual(
      { hash: sha256('pdf'), stored: true },
    );
    expect((await writer.have(runOf('B'), ['x@1']))[0].state).toBe('have');
    expect(store.events).toEqual([
      { topic: CONTENT_REFERENCED, payload: { hash: sha256('pdf') } },
    ]);
    expect(log.counts.get(a.runId)).toMatchObject({ blobs: 1, bytes: 3 });
    // sent again: read through and dropped
    const again = bytes('pdf');
    expect(await writer.putBlob(runOf('B'), 'x@1', again)).toEqual({
      hash: sha256('pdf'),
      stored: false,
    });
    expect(store.events).toHaveLength(1);
    expect(blobs.stored.size).toBe(1);
  });

  it('refuses bytes another run holds the lease of, takes them once it ran out', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T10:00') });
    const { writer, store } = await setup();
    await writer.have(runOf('A'), ['x@1']);
    const b = runOf('B');
    const refused = bytes('pdf');
    await expect(writer.putBlob(b, 'x@1', refused)).rejects.toMatchObject({
      reason: 'CONTENT_LEASED',
    });
    expect(refused.destroyed).toBe(true);
    vi.setSystemTime(Date.now() + LEASE_MS);
    await writer.putBlob(b, 'x@1', bytes('pdf'));
    expect(store.refs[0].hash).toBe(sha256('pdf'));
  });

  it("refuses bytes that don't hash to the sha256 sent", async () => {
    const { writer, store } = await setup();
    await expect(
      writer.putBlob(runOf('A'), 'x@1', bytes('pdf'), sha256('other')),
    ).rejects.toMatchObject({ reason: 'CONTENT_HASH_MISMATCH' });
    expect(store.refs[0].hash).toBeNull();
  });

  it('checks a sha256 that comes after the bytes once they are in', async () => {
    const { writer, store } = await setup();
    let sha: string | undefined;
    async function* parts() {
      yield Buffer.from('pdf');
      // the stream's last part says it
      sha = sha256('other');
    }
    const a = runOf('A');
    await expect(
      writer.putBlob(a, 'x@1', Readable.from(parts()), () => sha),
    ).rejects.toMatchObject({ reason: 'CONTENT_HASH_MISMATCH' });
    expect(store.refs[0].hash).toBeNull();
    sha = undefined;
    async function* again() {
      yield Buffer.from('pdf');
      sha = sha256('pdf');
    }
    expect(
      await writer.putBlob(a, 'x@1', Readable.from(again()), () => sha),
    ).toEqual({ hash: sha256('pdf'), stored: true });
  });

  it('renews the lease while the bytes come, at most every 30 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T10:00') });
    const { writer, store } = await setup();
    const a = runOf('A');
    await writer.have(a, ['x@1']);
    const renew = vi.spyOn(store, 'renewLease');
    const start = Date.now();
    async function* slow() {
      for (const after of [
        0,
        10_000,
        RENEW_MS,
        RENEW_MS + 10_000,
        2 * RENEW_MS,
      ]) {
        vi.setSystemTime(start + after);
        yield Buffer.from('chunk');
      }
    }
    await writer.putBlob(a, 'x@1', Readable.from(slow()));
    expect(
      renew.mock.calls.map(([, , until]) => until.getTime() - start),
    ).toEqual([RENEW_MS + LEASE_MS, 2 * RENEW_MS + LEASE_MS]);
  });

  it('frees the leases a run took on bytes it never sent at Finish', async () => {
    const { writer } = await setup();
    const a = runOf('A');
    await writer.have(a, ['x@1']);
    await writer.finish(a, { state: {} });
    expect((await writer.have(runOf('B'), ['x@1']))[0].state).toBe('missing');
  });

  it('tells a personal connection nothing, and keeps its bytes in its space', async () => {
    const { writer, store } = await setup();
    const a = runOf('A');
    await writer.have(a, ['x@1']);
    await writer.putBlob(a, 'x@1', bytes('pdf'));
    const p = runOf('P', false);
    expect(await writer.have(p, ['x@1'])).toEqual([
      { contentId: 'x@1', state: 'missing' },
    ]);
    await writer.upsert(p, [{ key: 'x', type: 'file', contentId: 'x@1' }]);
    await writer.putBlob(p, 'x@1', bytes('pdf'));
    expect(store.refs.map((r) => [r.space, r.contentId])).toEqual([
      ['canvas', 'x@1'],
      ['p:P', 'x@1'],
    ]);
    // even what it sent itself
    expect((await writer.have(p, ['x@1']))[0].state).toBe('missing');
  });

  it('keeps a personal connection to its quota of bytes', async () => {
    const { writer, store } = await setup();
    const p = runOf('P', false);
    await writer.upsert(
      p,
      ['a', 'b', 'c', 'd'].map((key) => ({
        key,
        type: 'file',
        contentId: `${key}@1`,
      })),
    );
    await writer.putBlob(p, 'a@1', bytes('x'.repeat(60)));
    await expect(
      writer.putBlob(p, 'b@1', bytes('y'.repeat(60))),
    ).rejects.toMatchObject({ reason: 'QUOTA' });
    await writer.putBlob(p, 'c@1', bytes('z'.repeat(40)));
    const full = bytes('w');
    await expect(writer.putBlob(p, 'd@1', full)).rejects.toMatchObject({
      reason: 'QUOTA',
    });
    expect(full.destroyed).toBe(true);
    expect(await store.bytesOf('p:P')).toBe(100);
    // a file taken away frees its share, its bytes kept or not
    await writer.remove(p, ['a']);
    expect(await store.bytesOf('p:P')).toBe(40);
    await writer.putBlob(p, 'b@1', bytes('y'.repeat(60)));
    expect(await store.bytesOf('p:P')).toBe(100);
  });

  it("refuses a personal connection's items that name again bytes past its quota", async () => {
    const { writer } = await setup();
    const p = runOf('P', false);
    const a = { key: 'a', type: 'file', contentId: 'a@1' };
    const b = { key: 'b', type: 'file', contentId: 'b@1' };
    await writer.upsert(p, [a]);
    await writer.putBlob(p, 'a@1', bytes('x'.repeat(60)));
    await writer.remove(p, ['a']);
    await writer.upsert(p, [b]);
    await writer.putBlob(p, 'b@1', bytes('y'.repeat(60)));
    // a's bytes are still kept, unnamed: naming them again is 120
    await expect(writer.upsert(p, [a])).rejects.toMatchObject({
      reason: 'QUOTA',
    });
  });

  it("takes a personal connection's items that add no bytes, at its quota too", async () => {
    const { writer } = await setup();
    const p = runOf('P', false);
    const a = { key: 'a', type: 'file', contentId: 'a@1' };
    await writer.upsert(p, [a]);
    await writer.putBlob(p, 'a@1', bytes('x'.repeat(100)));
    await writer.upsert(p, [
      { ...a, title: 'renamed' },
      { key: 'n', type: 'note' },
    ]);
  });

  it('takes from a personal connection only the bytes an item of it names', async () => {
    const { writer, store } = await setup();
    const p = runOf('P', false);
    const loose = bytes('z');
    await expect(writer.putBlob(p, 'z@1', loose)).rejects.toMatchObject({
      reason: 'INVALID_ITEM',
    });
    expect(loose.destroyed).toBe(true);
    expect(await store.bytesOf('p:P')).toBe(0);
    // a trusted one's need none
    await writer.putBlob(runOf('A'), 'z@1', bytes('z'));
  });
});

describe('sets (§4)', () => {
  const repo: ItemInput = { key: 'gh/o/r', type: 'repo' };
  const blob = (path: string, oid: string): ItemInput => ({
    key: `gh/o/r:${path}`,
    parent: 'gh/o/r',
    type: 'file',
    contentId: `gh:blob:${oid}`,
  });

  // a full run of A over a commit: the repo, its files, the set
  async function commit(
    writer: RunWriter,
    connectionId: string,
    key: string,
    files: ItemInput[],
    partial = false,
  ) {
    const run = runOf(connectionId);
    if ((await writer.haveSet(run, key)) === 'known') {
      await writer.useSet(run, 'gh/o/r', key);
    } else {
      await writer.upsert(run, [repo, ...files]);
      await writer.complete(run, 'gh/o/r');
      await writer.useSet(run, 'gh/o/r', key);
    }
    await writer.finish(run, { state: {}, partial });
  }

  it('registers a set after a full run, and a second connection gets it whole', async () => {
    const { writer, store, connections } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1'), blob('b', '2')]);
    // the files moved to the set; the repo stays the connection's own
    expect([...store.linksOf('A').keys()]).toEqual(['gh/o/r']);
    expect([...store.setLinksOf('A').keys()]).toEqual(['gh/o/r:a', 'gh/o/r:b']);

    const b = runOf('B');
    expect(await writer.haveSet(b, 'gh/o/r@1')).toBe('known');
    await writer.upsert(b, [repo]);
    await writer.useSet(b, 'gh/o/r', 'gh/o/r@1');
    expect([...store.setLinksOf('B').keys()]).toEqual(['gh/o/r:a', 'gh/o/r:b']);
    expect(connections.epochs.get('B')).toBe(1);
  });

  it('replaces the last set: what the new commit lacks is gone', async () => {
    const { writer, store } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1'), blob('b', '2')]);
    await commit(writer, 'A', 'gh/o/r@2', [blob('a', '1')]);
    expect([...store.setLinksOf('A').keys()]).toEqual(['gh/o/r:a']);
    expect(store.connectionSets).toHaveLength(1);
  });

  it('registers nothing for a partial run', async () => {
    const { writer, store } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1')], true);
    expect(store.sets.size).toBe(0);
    expect(store.linksOf('A').size).toBe(2);
  });

  it('are never known to a personal connection', async () => {
    const { writer } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1')]);
    expect(await writer.haveSet(runOf('P', false), 'gh/o/r@1')).toBe('unknown');
  });

  it("of a scope the space has no item for, known, leaves the connection's other links", async () => {
    const { writer, store } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1')]);
    const b = runOf('B');
    await writer.upsert(b, [course, tab, file(1)]);
    await writer.useSet(b, 'gh/x/y', 'gh/o/r@1');
    await writer.finish(b, { state: {} });
    expect([...store.linksOf('B').keys()]).toEqual(['c1', 'c1/files', 'f1']);
    expect(store.connectionSets.filter((s) => s.connectionId === 'B')).toEqual([
      expect.objectContaining({ scope: 'gh/x/y' }),
    ]);
  });

  it("of a scope the space has no item for, deferred, leaves the connection's links and registers nothing", async () => {
    const { writer, store } = await setup();
    const run = runOf('A');
    await writer.upsert(run, [course, tab, file(1)]);
    await writer.useSet(run, 'gh/x/y', 'gh/x/y@1');
    await writer.finish(run, { state: {} });
    expect([...store.linksOf('A').keys()]).toEqual(['c1', 'c1/files', 'f1']);
    expect(store.sets.size).toBe(0);
    expect(store.connectionSets).toHaveLength(0);
  });

  it('holds only what the registering run sent, not what an earlier partial run left', async () => {
    const { writer, store } = await setup();
    const partial = runOf('A');
    await writer.upsert(partial, [repo, blob('a', '1'), blob('b', '2')]);
    await writer.finish(partial, { state: {}, partial: true });

    const full = runOf('A');
    await writer.upsert(full, [repo, blob('a', '1')]);
    await writer.complete(full, '');
    await writer.useSet(full, '', 'gh/o/r@1');
    await writer.finish(full, { state: {} });

    const setId = store.sets.get('canvas\0gh/o/r@1')!;
    const members = store.links
      .filter((l) => l.setId === setId)
      .map((l) => store.keyOf(l.itemId));
    expect(members).toEqual(['gh/o/r', 'gh/o/r:a']);
  });

  it('a not found scope drops its set', async () => {
    const { writer, store } = await setup();
    await commit(writer, 'A', 'gh/o/r@1', [blob('a', '1')]);
    await writer.fail(runOf('A'), { scope: 'gh/o/r', code: 'not_found' });
    expect(store.connectionSets).toHaveLength(0);
    expect(store.linksOf('A').size).toBe(0);
  });
});

describe('RunWriter.finish', () => {
  it("keeps the state, the token's expiry and what the run expected", async () => {
    const { writer, connections, log } = await setup();
    const run = runOf('A');
    const expiresAt = new Date('2027-01-01');
    expect(
      await writer.finish(run, {
        state: { cursor: 3 },
        expected: 10,
        tokenExpiresAt: expiresAt,
      }),
    ).toEqual({ partial: false });
    expect(connections.states.get('A')).toEqual({
      state: { cursor: 3 },
      expiresAt,
    });
    expect(connections.epochs.get('A')).toBe(1);
    expect(log.expected.get(run.runId)).toBe(10);
  });

  it('refuses a state over 64 KiB, as postgres measures it', async () => {
    const { writer, connections } = await setup();
    // 64 KiB as JSON.stringify writes it, more as jsonb does
    const state = Object.fromEntries(
      Array.from({ length: 6000 }, (_, i) => [`k${i}`.padEnd(5, '_'), 0]),
    );
    expect(JSON.stringify(state).length).toBeLessThan(64 * 1024);
    await expect(writer.finish(runOf('A'), { state })).rejects.toMatchObject({
      reason: 'STATE_TOO_LARGE',
    });
    expect(connections.states.size).toBe(0);
  });

  it('confirms everything for a source that says nothing changed', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01') });
    const { writer, store } = await setup();
    await writer.upsert(runOf('A'), [course, tab]);
    vi.setSystemTime(new Date('2026-01-20'));
    await writer.finish(runOf('A'), { state: {}, unchanged: true });
    for (const link of store.linksOf('A').values())
      expect(link.confirmedAt).toEqual(new Date('2026-01-20'));
  });
});
