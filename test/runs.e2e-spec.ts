import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { Runs, RunSessions } from '../src/runs/contracts.js';
import { RUN_SCHEDULES_QUEUE } from '../src/runs/infrastructure/bullmq/run-schedules.js';
import { RunScheduler } from '../src/runs/application/scheduler.js';
import { bootApp } from './app.js';
import { FakeConnector, FakePluginsModule } from './fake-plugins.js';
import { connectionOf, runsOf } from './runs.js';

// a connector outside the hub, that decides itself when to go
const opening = (connector: string) => ({
  connector,
  title: 'Opening',
  kinds: [{ id: 'site', title: 'A site' }],
  initiator: 'RUN_INITIATOR_CONNECTOR' as const,
  delivery: 'DELIVERY_PULL' as const,
  topType: 'course',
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
    // one of a connection gone goes, when followed or reconciled at start
    const scheduler = app.get(RunScheduler);
    const keys = async () => (await queue.getJobSchedulers()).map((s) => s.key);
    const [gone1, gone2] = [randomUUID(), randomUUID()];
    for (const gone of [gone1, gone2])
      await queue.upsertJobScheduler(
        gone,
        { every: 60 * 60_000, offset: 60_000 },
        { name: 'tick', data: { connectionId: gone } },
      );
    await scheduler.follow(gone1);
    expect(await keys()).not.toContain(gone1);
    await scheduler.reconcile();
    expect(await keys()).toContain(id);
    expect(await keys()).not.toContain(gone2);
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
