import type { INestApplication } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { hashOfToken } from '../src/runs/domain/run-token.js';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { REDIS } from '../src/platform/redis/redis.module.js';
import { Runs, RunSessions } from '../src/runs/contracts.js';
import { BullmqRunQueues } from '../src/runs/infrastructure/bullmq/run-queues.js';
import { RUN_SCHEDULES_QUEUE } from '../src/runs/infrastructure/bullmq/run-schedules.js';
import { RunWorkers } from '../src/runs/infrastructure/bullmq/run-workers.js';
import { RunScheduler } from '../src/runs/application/scheduler.js';
import { bootApp } from './app.js';
import { FakeConnector, FakePluginsModule } from './fake-plugins.js';
import { connectionOf, runsOf } from './runs.js';

const never = new AbortController().signal;

// a pull connector outside the hub, that the hub starts runs of
const pulled = (connector: string) => ({
  connector,
  title: 'Pulled',
  kinds: [{ id: 'site', title: 'A site' }],
  initiator: 'RUN_INITIATOR_HUB' as const,
  delivery: 'DELIVERY_PULL' as const,
  topType: 'course',
});

// one that decides itself when to go
const opening = (connector: string) => ({
  ...pulled(connector),
  initiator: 'RUN_INITIATOR_CONNECTOR' as const,
});

// The wiring of runs on Postgres and Redis: the rules are the use cases'
// unit specs'.
describe('runs', { timeout: 20_000 }, () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
  });

  afterAll(() => app.close());

  const syncNow = (connectionId: string) =>
    app.get(EventBus).publish(new RunRequestedEvent(connectionId, 'manual'));

  it("runs a built-in connector in process when asked, its run's progress counted", async () => {
    const id = await connectionOf(app);
    syncNow(id);

    await vi.waitFor(
      async () =>
        expect(await runsOf(app, id)).toEqual([
          expect.objectContaining({
            trigger: 'manual',
            status: 'succeeded',
            attempt: 1,
            upserts: 3,
            blobs: expect.any(Number),
          }),
        ]),
      { timeout: 10_000, interval: 200 },
    );
    const connection = await app
      .get(PrismaService)
      .connection.findUniqueOrThrow({ where: { id } });
    expect(connection.state).toEqual({
      runs: app.get(FakeConnector).runs,
    });
  });

  it('schedules a connection the hub runs, at its own offset', async () => {
    const id = await connectionOf(app);
    await app.get(RunScheduler).follow(id);
    const queue = app.get<Queue>(getQueueToken(RUN_SCHEDULES_QUEUE));
    expect(
      (await queue.getJobSchedulers()).find((s) => s.key === id),
    ).toMatchObject({ every: 60 * 60_000 });
  });

  it('gives a pull connector its run once, and again once its lease ran out', async () => {
    const connector = `pull-${Date.now()}`;
    const id = await connectionOf(app, {
      manifest: pulled(connector),
      transport: 'grpc',
    });
    // its queue's worker, as a worker process starts it, checking for
    // stalled jobs
    await app.get(RunWorkers).refresh();
    const runs = app.get(Runs);
    const run = (await runs.request(id, 'manual'))!;

    const [a, b] = await Promise.all([
      runs.next(connector, 2_000, never),
      runs.next(connector, 2_000, never),
    ]);
    const grants = [a, b].filter((g) => g !== null);
    expect(grants.map((g) => g.runId)).toEqual([run.id]);
    const [grant] = grants;
    await app.get(RunSessions).open(grant.token);

    // the lease runs out: BullMQ's stalled check puts the job back
    const queue = app.get(BullmqRunQueues).queue(connector);
    const lock = `${queue.toKey(run.id)}:lock`;
    await app.get<Redis>(REDIS).del(lock);
    await expect(app.get(RunSessions).open(grant.token)).rejects.toThrow(
      'its lease ran out',
    );
    // a check marks the active jobs, a later one puts back those whose lock
    // is gone: each start checks at once, with the mark of the last check
    // (which holds the next one off for stalledInterval) taken away
    const taker = app.get(BullmqRunQueues).taker(connector);
    await vi.waitFor(
      async () => {
        await app.get<Redis>(REDIS).del(queue.toKey('stalled-check'));
        await taker.startStalledCheckTimer();
        expect(await queue.getJobState(run.id)).toBe('waiting');
      },
      { timeout: 10_000, interval: 300 },
    );
    await vi.waitFor(async () =>
      expect((await runsOf(app, id))[0].status).toBe('queued'),
    );

    const again = (await runs.next(connector, 2_000, never))!;
    expect(again.runId).toBe(run.id);
    expect((await runsOf(app, id))[0]).toMatchObject({
      status: 'running',
      attempt: 2,
      tokenHash: hashOfToken(again.token),
    });
    const session = await app.get(RunSessions).open(again.token);
    await app.get(RunSessions).finish(session, { state: { at: 1 } });
    expect((await runsOf(app, id))[0].status).toBe('succeeded');
  });

  it('wakes a waiting NextRun when a run is queued', async () => {
    const connector = `wake-${Date.now()}`;
    const id = await connectionOf(app, {
      manifest: pulled(connector),
      transport: 'grpc',
    });
    const runs = app.get(Runs);
    const waiting = runs.next(connector, 10_000, never);
    const run = (await runs.request(id, 'manual'))!;
    expect((await waiting)?.runId).toBe(run.id);
  });

  it('opens a run in the same table for a connector that decides itself', async () => {
    const connector = `open-${Date.now()}`;
    const id = await connectionOf(app, {
      manifest: opening(connector),
      transport: 'grpc',
    });
    const grant = await app.get(Runs).open(connector, id);
    expect(await runsOf(app, id)).toEqual([
      expect.objectContaining({
        id: grant.runId,
        trigger: 'connector',
        status: 'running',
        jobId: null,
      }),
    ]);
    const sessions = app.get(RunSessions);
    await sessions.finish(await sessions.open(grant.token), {
      state: null,
      partial: true,
    });
    expect((await runsOf(app, id))[0].status).toBe('partial');
  });
});
