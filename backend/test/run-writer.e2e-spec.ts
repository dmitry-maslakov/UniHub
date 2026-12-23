import { Readable } from 'node:stream';
import { ConfigModule } from '@nestjs/config';
import { Outbox } from '@nestjs/outbox';
import { Test, type TestingModule } from '@nestjs/testing';
import { RunWriter } from '../src/catalog/application/run-writer.js';
import { catalogConfig } from '../src/catalog/catalog.config.js';
import { CONTENT_REFERENCED } from '../src/catalog/domain/events.js';
import type { ItemInput } from '../src/catalog/domain/run/item.js';
import { MAX_MESSAGE } from '../src/catalog/domain/run/finish.js';
import { LEASE_MS } from '../src/catalog/domain/run/lease.js';
import type { RunCtx } from '../src/catalog/domain/run/run-ctx.js';
import {
  ConnectionFacts,
  RunLog,
} from '../src/catalog/infrastructure/run-facts.js';
import { RunStore } from '../src/catalog/infrastructure/run.store.js';
import { DatabaseModule } from '../src/platform/database/database.module.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { BlobStore } from '../src/storage/contracts.js';
import { InMemoryBlobs } from './in-memory-blobs.js';
import { sha256 } from './sha256.js';

// RunWriter's rules on Postgres, through its SQL, the migration's checks
// included
describe('RunWriter on Postgres', () => {
  let module: TestingModule;
  let writer: RunWriter;
  let db: PrismaService;
  const outbox = { add: vi.fn() };
  const blobs = new InMemoryBlobs({ maxBytes: 1000 });

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
      providers: [
        RunWriter,
        RunStore,
        ConnectionFacts,
        RunLog,
        { provide: Outbox, useValue: outbox },
        { provide: BlobStore, useValue: blobs },
        {
          provide: catalogConfig.KEY,
          useValue: { personalMaxItems: 5, personalMaxBytes: 100 },
        },
      ],
    }).compile();
    await module.init();
    writer = module.get(RunWriter);
    db = module.get(PrismaService);
    await db.connector.upsert({
      where: { id: 'runs-test' },
      create: { id: 'runs-test', transport: 'builtin', trust: 'trusted' },
      update: {},
    });
  });

  afterAll(() => module.close());

  let n = 0;
  // a connection of its own for each test, and a run of it
  async function connection() {
    const { id } = await db.connection.create({
      data: {
        connectorId: 'runs-test',
        kind: 'k',
        ownerType: 'user',
        ownerId: `u${++n}`,
        label: 'l',
        space: 'runs-test',
      },
    });
    return id;
  }
  async function runOf(connectionId: string): Promise<RunCtx> {
    const { id } = await db.run.create({
      // history only: the writer reads no status
      data: { connectionId, trigger: 'manual', status: 'succeeded' },
    });
    return {
      runId: id,
      connectionId,
      space: `runs-test-${connectionId}`,
      trusted: true,
      topType: 'course',
    };
  }
  const keysOf = async (connectionId: string) =>
    (
      await db.link.findMany({
        where: { connectionId },
        select: { item: { select: { key: true } } },
        orderBy: { createdAt: 'asc' },
      })
    )
      .map((l) => l.item.key)
      .sort();

  const tree = (): ItemInput[] => [
    { key: 'c1', type: 'course', title: 'C1', text: 'about' },
    { key: 'c1/t', parent: 'c1', type: 'tab' },
    { key: 'f1', parent: 'c1/t', type: 'file', contentId: 'f1@1', size: 3 },
    { key: 'f2', parent: 'c1/t', type: 'file', contentId: 'f2@1' },
    { key: 'a1', parent: 'f2', type: 'attachment' },
  ];

  it('writes items, links, texts and refs, and completes a scope at Finish', async () => {
    const c = await connection();
    await writer.upsert(await runOf(c), tree());
    const link = await db.link.findFirstOrThrow({
      where: { connectionId: c, item: { key: 'f1' } },
      include: { contentRef: true, root: true },
    });
    expect(link).toMatchObject({
      root: { key: 'c1' },
      size: 3n,
      contentRef: { contentId: 'f1@1', hash: null },
    });

    const run = await runOf(c);
    await writer.upsert(run, [tree()[2]]);
    await writer.complete(run, 'c1/t');
    expect(await keysOf(c)).toHaveLength(5);
    await writer.finish(run, { state: { at: 1 }, expected: 9 });
    expect(await keysOf(c)).toEqual(['c1', 'c1/t', 'f1']);
    expect(
      await db.run.findUniqueOrThrow({ where: { id: run.runId } }),
    ).toMatchObject({ upserts: 1, expected: 9 });
    expect(
      await db.connection.findUniqueOrThrow({ where: { id: c } }),
    ).toMatchObject({ state: { at: 1 }, epoch: 1 });
    expect(await db.runDeferred.count({ where: { runId: run.runId } })).toBe(0);
  });

  it('removes and closes scopes with what is under them', async () => {
    const c = await connection();
    await writer.upsert(await runOf(c), tree());
    await writer.remove(await runOf(c), ['f2']);
    expect(await keysOf(c)).toEqual(['c1', 'c1/t', 'f1']);
    await writer.fail(await runOf(c), { scope: 'c1/t', code: 'not_found' });
    expect(await keysOf(c)).toEqual(['c1']);
    const { epoch } = await db.connection.findUniqueOrThrow({
      where: { id: c },
    });
    await writer.fail(await runOf(c), { scope: '', code: 'auth' });
    // read no more: rejected, and what was read of it is stale
    expect(
      await db.connection.findUniqueOrThrow({ where: { id: c } }),
    ).toMatchObject({ status: 'rejected', epoch: epoch + 1 });
  });

  it("counts a personal connection's bytes some link names, and only takes those", async () => {
    const c = await connection();
    const p = { ...(await runOf(c)), space: `p:${c}`, trusted: false };
    const store = module.get(RunStore);
    await expect(
      writer.putBlob(p, 'loose@1', Readable.from([Buffer.from('x')])),
    ).rejects.toMatchObject({ reason: 'INVALID_ITEM' });
    await writer.upsert(p, [
      { key: 'a', type: 'file', contentId: 'a@1' },
      { key: 'b', type: 'file', contentId: 'b@1' },
    ]);
    await writer.putBlob(
      p,
      'a@1',
      Readable.from([Buffer.from('x'.repeat(60))]),
    );
    await writer.putBlob(
      p,
      'b@1',
      Readable.from([Buffer.from('y'.repeat(30))]),
    );
    expect(await store.bytesOf(p.space)).toBe(90);
    await writer.remove(p, ['a']);
    expect(await store.bytesOf(p.space)).toBe(30);
    // c fills the quota; a's bytes, kept, can't be named again past it,
    // and the batch is undone
    await writer.upsert(p, [{ key: 'c', type: 'file', contentId: 'c@1' }]);
    await writer.putBlob(
      p,
      'c@1',
      Readable.from([Buffer.from('z'.repeat(60))]),
    );
    await expect(
      writer.upsert(p, [{ key: 'a', type: 'file', contentId: 'a@1' }]),
    ).rejects.toMatchObject({ reason: 'QUOTA' });
    expect(await keysOf(c)).toEqual(['b', 'c']);
  });

  it('leases, stores and answers bytes', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T10:00') });
    try {
      const a = await runOf(await connection());
      const b = { ...(await runOf(await connection())), space: a.space };
      expect((await writer.have(a, ['x@1']))[0].state).toBe('missing');
      expect((await writer.have(b, ['x@1']))[0].state).toBe('downloading');
      vi.setSystemTime(Date.now() + LEASE_MS);
      expect((await writer.have(b, ['x@1']))[0].state).toBe('missing');
      await writer.putBlob(b, 'x@1', Readable.from([Buffer.from('pdf')]));
      expect((await writer.have(a, ['x@1']))[0].state).toBe('have');
      expect(outbox.add).toHaveBeenCalledWith(expect.anything(), [
        { topic: CONTENT_REFERENCED, payload: { hash: sha256('pdf') } },
      ]);
      expect(
        await db.run.findUniqueOrThrow({ where: { id: b.runId } }),
      ).toMatchObject({ blobs: 1, bytes: 3n });
      // a lease a run never used is freed at its Finish
      await writer.have(a, ['y@1']);
      await writer.finish(a, { state: {} });
      expect((await writer.have(b, ['y@1']))[0].state).toBe('missing');
    } finally {
      vi.useRealTimers();
    }
  });

  it('registers a set at Finish, shares it, and replaces it', async () => {
    const a = await connection();
    const run = await runOf(a);
    const space = run.space;
    await writer.upsert(run, tree());
    await writer.useSet(run, 'c1', 'c1@1');
    await writer.finish(run, { state: {} });
    expect(await keysOf(a)).toEqual(['c1']);
    const set = await db.itemSet.findUniqueOrThrow({
      where: { space_key: { space, key: 'c1@1' } },
      include: { members: { include: { item: true } } },
    });
    expect(set.members.map((m) => m.item.key).sort()).toEqual([
      'a1',
      'c1/t',
      'f1',
      'f2',
    ]);

    const b = { ...(await runOf(await connection())), space };
    expect(await writer.haveSet(b, 'c1@1')).toBe('known');
    await writer.upsert(b, [tree()[0]]);
    await writer.useSet(b, 'c1', 'c1@1');
    // a new commit of A replaces the set it reads
    const next = await runOf(a);
    await writer.upsert(next, tree().slice(0, 3));
    await writer.useSet(next, 'c1', 'c1@2');
    await writer.finish(next, { state: {} });
    expect(
      await db.connectionSet.findMany({
        where: { connectionId: { in: [a, b.connectionId] } },
        select: { connectionId: true, set: { select: { key: true } } },
      }),
    ).toEqual(
      expect.arrayContaining([
        { connectionId: a, set: { key: 'c1@2' } },
        { connectionId: b.connectionId, set: { key: 'c1@1' } },
      ]),
    );
  });

  it('takes a personal connection to its quota of items, and a removed one frees its place', async () => {
    const c = await connection();
    const p = { ...(await runOf(c)), space: `p:${c}`, trusted: false };
    const file = (n: number): ItemInput => ({ key: `f${n}`, type: 'file' });
    await writer.upsert(p, [1, 2, 3, 4, 5].map(file));
    // sent again, nothing new
    await writer.upsert(p, [file(1)]);
    await expect(writer.upsert(p, [file(6)])).rejects.toMatchObject({
      reason: 'QUOTA',
    });
    await writer.remove(p, ['f1']);
    await writer.upsert(p, [file(6)]);
    expect(await keysOf(c)).toHaveLength(5);
  });

  it("refuses bytes that don't hash to the sha256 sent, before or after them, and stores none", async () => {
    const run = await runOf(await connection());
    const hash = async () =>
      (
        await db.contentRef.findFirst({
          where: { space: run.space, contentId: 'x@1' },
        })
      )?.hash ?? null;
    await expect(
      writer.putBlob(
        run,
        'x@1',
        Readable.from([Buffer.from('slides')]),
        sha256('other'),
      ),
    ).rejects.toMatchObject({ reason: 'CONTENT_HASH_MISMATCH' });
    let sha: string | undefined;
    async function* parts(said: string) {
      yield Buffer.from('slides');
      // the stream's last part says it
      sha = sha256(said);
    }
    await expect(
      writer.putBlob(run, 'x@1', Readable.from(parts('other')), () => sha),
    ).rejects.toMatchObject({ reason: 'CONTENT_HASH_MISMATCH' });
    expect(await hash()).toBeNull();
    expect(blobs.stored.has(sha256('slides'))).toBe(false);
    expect(
      await writer.putBlob(
        run,
        'x@1',
        Readable.from(parts('slides')),
        () => sha,
      ),
    ).toEqual({ hash: sha256('slides'), stored: true });
  });

  it('applies neither Complete nor a set for a partial run, and a set holds only what the run that registers it sent', async () => {
    const c = await connection();
    const partial = await runOf(c);
    await writer.upsert(partial, tree());
    await writer.complete(partial, '');
    await writer.useSet(partial, '', 'all@1');
    await writer.finish(partial, { state: {}, partial: true });
    expect(await keysOf(c)).toHaveLength(5);
    expect(await db.itemSet.count({ where: { space: partial.space } })).toBe(0);

    const full = await runOf(c);
    await writer.upsert(full, tree().slice(0, 3));
    await writer.complete(full, '');
    await writer.useSet(full, '', 'all@1');
    await writer.finish(full, { state: {} });
    const set = await db.itemSet.findUniqueOrThrow({
      where: { space_key: { space: full.space, key: 'all@1' } },
      include: { members: { include: { item: true } } },
    });
    expect(set.members.map((m) => m.item.key).sort()).toEqual([
      'c1',
      'c1/t',
      'f1',
    ]);
  });

  it("keeps the state within the database's check", async () => {
    const c = await connection();
    const state = Object.fromEntries(
      Array.from({ length: 5400 }, (_, i) => [`k${i}`.padEnd(5, '_'), 0]),
    );
    // as jsonb writes it out, under 64 KiB
    await writer.finish(await runOf(c), { state });
    const big = Object.fromEntries(
      Array.from({ length: 5500 }, (_, i) => [`k${i}`.padEnd(5, '_'), 0]),
    );
    await expect(
      writer.finish(await runOf(c), { state: big }),
    ).rejects.toMatchObject({ reason: 'STATE_TOO_LARGE' });
  });
  it('tells a personal connection nothing of what its space holds, and closes nothing on its not_found', async () => {
    const trusted = await runOf(await connection());
    await writer.putBlob(trusted, 'x@1', Readable.from([Buffer.from('pdf')]));
    await writer.upsert(trusted, tree());
    await writer.useSet(trusted, 'c1', 'c1@1');
    await writer.finish(trusted, { state: {} });
    const c = await connection();
    const p = { ...(await runOf(c)), trusted: false, space: trusted.space };
    expect(await writer.have(p, ['x@1'])).toEqual([
      { contentId: 'x@1', state: 'missing' },
    ]);
    expect(await writer.haveSet(p, 'c1@1')).toBe('unknown');
    await writer.upsert(p, tree().slice(0, 3));
    await writer.fail(p, { scope: 'c1', code: 'not_found' });
    await writer.fail(p, { scope: '', code: 'forbidden' });
    expect(await keysOf(c)).toEqual(['c1', 'c1/t', 'f1']);
  });

  it("completes a scope of its own connection only, and keeps a failure's message short", async () => {
    const a = await connection();
    const b = await connection();
    const runA = await runOf(a);
    const runB = { ...(await runOf(b)), space: runA.space };
    await writer.upsert(runA, tree());
    await writer.upsert(runB, tree());
    const next = await runOf(a);
    await writer.upsert(next, [tree()[2]]);
    await writer.complete(next, 'c1/t');
    await writer.fail(next, {
      scope: 'c1/t',
      code: 'down',
      message: 'x'.repeat(MAX_MESSAGE + 50),
    });
    await writer.finish(next, { state: {} });
    expect(await keysOf(a)).toEqual(['c1', 'c1/t', 'f1']);
    expect(await keysOf(b)).toHaveLength(5);
    const row = await db.run.findUniqueOrThrow({ where: { id: next.runId } });
    expect(row.failMessage).toHaveLength(MAX_MESSAGE);
  });

  it('refuses bytes while another run holds the lease on them', async () => {
    const a = await runOf(await connection());
    const b = { ...(await runOf(await connection())), space: a.space };
    expect((await writer.have(a, ['l@1']))[0].state).toBe('missing');
    await expect(
      writer.putBlob(b, 'l@1', Readable.from([Buffer.from('pdf')])),
    ).rejects.toMatchObject({ reason: 'CONTENT_LEASED' });
    expect(
      await writer.putBlob(a, 'l@1', Readable.from([Buffer.from('pdf')])),
    ).toMatchObject({ stored: true });
  });
});
