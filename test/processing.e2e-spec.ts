import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PluginName } from '@app/kernel';
import { CONTENT_REFERENCED } from '../src/catalog/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { Holders } from '../src/processing/application/holders.js';
import {
  jobId,
  type PluginJob,
  type ProcessJob,
} from '../src/processing/application/plugin-job.js';
import { PluginJobQueue } from '../src/processing/application/ports.js';
import { Reconcile } from '../src/processing/application/reconcile.js';
import { UnpackingRepository } from '../src/processing/domain/unpacking.js';
import { PLUGINS_QUEUE } from '../src/processing/infrastructure/plugins.queue.js';
import { bootApp } from './app.js';
import { FakePluginsModule, FakeTextProcessor } from './fake-plugins.js';
import { published } from './outbox.js';
import { sha256 } from './sha256.js';
import { sourceOf, type Source } from './sources.js';

// processing as BullMQ and postgres run it, on bytes a connector's run
// stores and links name: jobs by the work's id, processors taken by the
// links' names, what's stored. What runs and what's skipped is checked on
// fakes (Dispatch, ProcessContent, Reconcile, Holders).

const connector = 'processing-test';
// fake-text's work on some content
const job = (content: string): ProcessJob => ({
  kind: 'process',
  key: {
    hash: sha256(content),
    processor: PluginName.parse('fake-text'),
    version: 1,
  },
});
const text = 'the same notes in two courses';
const notes = job(text);
const { hash } = notes.key;
const WAIT = { timeout: 10_000, interval: 200 };

describe('processing', { timeout: 20_000 }, () => {
  let app: INestApplication;
  let source: Source;
  let prisma: PrismaService;

  const stored = (key = notes.key) =>
    prisma.representation.findUnique({
      where: { hash_processor_version: key },
    });
  // files the connection holds, each named so, all of one content id,
  // its bytes uploaded
  const upload = async (
    names: readonly string[],
    content: string,
    contentId = `${names[0]}@1`,
  ) => {
    await source.send(
      names.map((name) => ({
        key: name,
        type: 'file',
        title: name,
        contentId,
      })),
    );
    return source.upload(contentId, content);
  };
  const remove = (key: string) =>
    prisma.link.deleteMany({
      where: { connectionId: source.connectionId, item: { key } },
    });

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
    prisma = app.get(PrismaService);
    source = await sourceOf(app, {
      connector,
      owner: { type: 'group', id: 'all' },
    });
  });

  afterAll(() => app.close());

  it("stores what a processor taken by the link's name made of the bytes uploaded", async () => {
    expect(await upload(['a.txt'], text)).toBe(hash);

    await vi.waitFor(
      async () => expect((await stored())?.parts).toEqual([text]),
      WAIT,
    );
  });

  it('processes the same bytes under another content id only once', async () => {
    const seen = () =>
      app.get(FakeTextProcessor).seen.filter((t) => t === text).length;
    const queue = app.get<Queue<PluginJob>>(getQueueToken(PLUGINS_QUEUE));
    // a's job, kept for a day once done: its id is the work's
    await vi.waitFor(async () =>
      expect(await queue.getJobState(jobId(notes))).toBe('completed'),
    );
    const announced = published(
      app,
      ({ topic, payload }) =>
        topic === CONTENT_REFERENCED &&
        (payload as { hash: string }).hash === hash,
    );

    await upload(['b.txt'], text);
    await announced;

    // b's processing is that job, so nothing more was queued
    expect(
      (
        await queue.getJobs(['wait', 'active', 'delayed', 'prioritized'])
      ).filter(({ data }) => data.kind === 'process' && data.key.hash === hash),
    ).toEqual([]);
    expect(seen()).toBe(1);
  });

  // a processor takes the bytes if it takes any name a link gives them
  it('processes bytes by any of the names the links holding them give', async () => {
    const scan = 'a scan, named twice';

    await upload(['scan.bin', 'scan.txt'], scan);

    await vi.waitFor(
      async () => expect((await stored(job(scan).key))?.parts).toEqual([scan]),
      WAIT,
    );
  });

  it('queues processing that went missing', async () => {
    await prisma.representation.delete({
      where: { hash_processor_version: notes.key },
    });

    expect(await app.get(Reconcile).run()).toBeGreaterThanOrEqual(1);
    await vi.waitFor(async () => expect(await stored()).not.toBeNull(), WAIT);
  });

  it('unpacks a container into a tree, then processes its members by their names', async () => {
    // no link holds the member's text: fake-text takes it by its path's name
    const inside = 'a member\fof a bundle';
    const lab = JSON.stringify({ 'docs/inside.txt': inside, 'empty.bin': '' });
    await upload(['lab.bundle'], lab);

    await vi.waitFor(
      async () =>
        expect(await stored(job(inside).key)).toMatchObject({
          parts: ['a member', 'of a bundle'],
        }),
      WAIT,
    );
    expect(await app.get(UnpackingRepository).current(sha256(lab))).toEqual({
      hash: sha256(lab),
      unpacker: 'fake-bundle',
      version: 1,
      policy: 1,
      members: [
        {
          path: 'docs/inside.txt',
          hash: sha256(inside),
          size: 20,
          mime: null,
          leftOut: null,
        },
        {
          path: 'empty.bin',
          hash: sha256(''),
          size: 0,
          mime: null,
          leftOut: null,
        },
      ],
      cutShort: null,
    });
  });

  // the links are the holders: bytes no link holds, and members of an
  // archive no link holds, are read by nothing
  it('takes bytes for held while a link holds them, a member while a link holds its archive', async () => {
    const holders = app.get(Holders);
    const inside = 'held: a member';
    const kept = JSON.stringify({ 'docs/held.txt': inside });
    await upload(['held.bundle'], kept);
    await vi.waitFor(
      async () => expect(await stored(job(inside).key)).not.toBeNull(),
      WAIT,
    );
    expect(await holders.of(sha256(kept))).toEqual([
      { name: 'held.bundle', mime: null },
    ]);
    expect(await holders.of(sha256(inside))).toEqual([
      { name: 'held.txt', mime: null },
    ]);

    await remove('held.bundle');

    expect(await holders.of(sha256(kept))).toEqual([]);
    expect(await holders.of(sha256(inside))).toEqual([]);
  });

  it("replaces a content's tree whole", async () => {
    const unpackings = app.get(UnpackingRepository);
    const tree = {
      hash: sha256('a tree made again'),
      unpacker: PluginName.parse('fake-bundle'),
      version: 1,
      policy: 1,
      cutShort: null,
    };
    const member = (path: string, content: string) => ({
      path,
      hash: sha256(content),
      size: content.length,
      mime: null,
      leftOut: null,
    });
    await unpackings.save({
      ...tree,
      members: [member('a.c', 'a'), member('b.c', 'b')],
    });

    await unpackings.save({
      ...tree,
      version: 2,
      members: [
        member('b.c', 'b'),
        {
          ...member('big.c', ''),
          hash: null,
          size: 3e9,
          leftOut: 'TOO_LARGE' as const,
        },
      ],
      cutShort: 'the container: bad header',
    });

    expect(await unpackings.current(tree.hash)).toEqual({
      ...tree,
      version: 2,
      members: [
        member('b.c', 'b'),
        { ...member('big.c', ''), hash: null, size: 3e9, leftOut: 'TOO_LARGE' },
      ],
      cutShort: 'the container: bad header',
    });
    expect(await unpackings.holding(sha256('a'))).toEqual([]);
    expect(await unpackings.holding(sha256('b'))).toEqual([
      { container: tree.hash, path: 'b.c', mime: null },
    ]);
  });

  it('queues the same processing once, whether a message or a reconcile asks first', async () => {
    const queue = app.get<Queue>(getQueueToken(PLUGINS_QUEUE));
    const jobs = app.get(PluginJobQueue);
    const sent = job('sent first');
    const reconciled = job('reconciled first');
    const queued = async ({ key }: ProcessJob) =>
      (await queue.getJobs(['wait', 'prioritized'])).filter(
        ({ data }) => data.key?.hash === key.hash,
      ).length;

    // nothing runs before it's counted
    await queue.pause();
    try {
      await jobs.enqueue([sent]);
      await jobs.requeue(sent);
      await jobs.requeue(reconciled);
      await jobs.enqueue([reconciled]);

      expect([await queued(sent), await queued(reconciled)]).toEqual([1, 1]);
    } finally {
      await queue.resume();
    }
  });

  it("runs a change's job before a reconcile's queued earlier", async () => {
    // a file uploaded now doesn't wait behind a backfill
    const queue = app.get<Queue>(getQueueToken(PLUGINS_QUEUE));
    const jobs = app.get(PluginJobQueue);
    const reconciled = job('reconciled, queued first');
    const sent = job('sent after');
    // a change to what a reconcile has waiting moves that job ahead
    const both = job('reconciled, then sent');
    const stateOf = async ({ key }: ProcessJob) =>
      (await queue.getJobs(['wait', 'prioritized']))
        .find(({ data }) => data.key?.hash === key.hash)
        ?.getState();

    await queue.pause();
    try {
      await jobs.requeue(reconciled);
      await jobs.requeue(both);
      await jobs.enqueue([sent, both]);

      // BullMQ takes every job waiting before any prioritized one
      expect([
        await stateOf(sent),
        await stateOf(reconciled),
        await stateOf(both),
      ]).toEqual(['waiting', 'prioritized', 'waiting']);
    } finally {
      await queue.resume();
    }
  });

  it('queues it again once the last reconcile job for it is done', async () => {
    // that job is kept in redis for a day; it mustn't block the next run.
    // Done means finished in redis too, not just its result saved: its
    // deduplication ends then (other spec files share the queue, so not
    // "no jobs left")
    const queue = app.get<Queue>(getQueueToken(PLUGINS_QUEUE));
    await vi.waitFor(
      async () =>
        expect(await queue.getDeduplicationJobId(jobId(notes))).toBeNull(),
      { timeout: 10_000, interval: 100 },
    );
    await prisma.representation.delete({
      where: { hash_processor_version: notes.key },
    });

    await app.get(Reconcile).run();
    await vi.waitFor(async () => expect(await stored()).not.toBeNull(), WAIT);
  });
});
