import { once } from 'node:events';
import { connect } from 'node:net';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { EventBus } from '@nestjs/cqrs';
import { getQueueToken } from '@nestjs/bullmq';
import { OutboxRelay } from '@nestjs/outbox';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PLUGINS_QUEUE } from '../src/processing/infrastructure/plugins.queue.js';
import { SEARCH_INDEX_QUEUE } from '../src/processing/infrastructure/search/search-index.queue.js';
import { BullmqRunQueues } from '../src/runs/infrastructure/bullmq/run-queues.js';
import { RUN_SCHEDULES_QUEUE } from '../src/runs/infrastructure/bullmq/run-schedules.js';
import { bootApp, bootWorker } from './app.js';
import { testEnv } from './env.js';
import {
  FAKE_CONNECTOR,
  FakeConnector,
  FakePluginsModule,
} from './fake-plugins.js';
import { connectionOf, runsOf } from './runs.js';

// the e2e redis db: a developer's own app may share the server
const db = new URL(testEnv.REDIS_URL).pathname.slice(1);

// how many workers BullMQ lists for each queue (README's way to tell a
// worker is alive)
const workers = (app: INestApplicationContext) =>
  Promise.all(
    [
      app.get<Queue>(getQueueToken(RUN_SCHEDULES_QUEUE)),
      app.get<Queue>(getQueueToken(PLUGINS_QUEUE)),
      app.get<Queue>(getQueueToken(SEARCH_INDEX_QUEUE)),
      app.get(BullmqRunQueues).queue(FAKE_CONNECTOR),
    ].map(
      async (queue) =>
        (await queue.getWorkers()).filter((w) => w.db === db).length,
    ),
  );

// what the scheduler holds: crons, intervals and what runs once the app is
// up
const scheduled = (app: INestApplicationContext) => {
  const scheduler = app.get(SchedulerRegistry);
  return {
    crons: [...scheduler.getCronJobs().keys()].sort(),
    intervals: scheduler.getIntervals().sort(),
    timeouts: scheduler.getTimeouts().sort(),
  };
};

// APP_ROLE's wiring: an api process serves and only adds work, a worker does
// it with no server of its own. All of it in one, the default, is what every
// other spec boots.
describe('roles', () => {
  let api: INestApplication | undefined;
  let worker: INestApplicationContext | undefined;

  afterAll(async () => {
    await api?.close();
    await worker?.close();
  });

  it('an api process adds work that only a worker does, which serves nothing', async () => {
    api = await bootApp({ role: 'api', imports: [FakePluginsModule] });
    await request(api.getHttpServer()).get('/api/health').expect(200);

    // "sync now", as the route asks: a run queued
    const connectionId = await connectionOf(api);
    api.get(EventBus).publish(new RunRequestedEvent(connectionId, 'manual'));
    await vi.waitFor(async () =>
      expect(await runsOf(api!, connectionId)).toEqual([
        expect.objectContaining({ status: 'queued' }),
      ]),
    );
    const [run] = await runsOf(api, connectionId);
    const runs = api.get(BullmqRunQueues).queue(FAKE_CONNECTOR);
    expect(await runs.getJobState(run.id)).toBe('waiting');

    // nothing here takes it: no workers, no relay, nothing scheduled
    expect(await workers(api)).toEqual([0, 0, 0, 0]);
    expect(api.get(OutboxRelay).running).toBe(false);
    expect(scheduled(api)).toEqual({ crons: [], intervals: [], timeouts: [] });
    await api.close();
    api = undefined;

    worker = await bootWorker({ imports: [FakePluginsModule] });
    await vi.waitFor(async () =>
      expect(await workers(worker!)).toEqual([1, 1, 1, 1]),
    );
    expect(scheduled(worker)).toEqual({
      crons: [
        'lifecycle',
        'outbox-retention',
        'reconcile',
        'reconcile-index',
        'uploads-expired',
      ],
      intervals: ['runs-opened', 'runs-workers'],
      timeouts: [
        'reconcile-at-start',
        'reconcile-index-at-start',
        'runs-at-start',
      ],
    });

    // the api's run, run by the worker
    await vi.waitFor(
      async () =>
        expect((await runsOf(worker!, connectionId))[0].status).toBe(
          'succeeded',
        ),
      { timeout: 10_000, interval: 200 },
    );
    expect(worker.get(FakeConnector).runs).toBeGreaterThan(0);

    expect(worker.get(HttpAdapterHost).httpAdapter).toBeUndefined();
    const [host, port] = testEnv.GRPC_URL.split(':');
    await expect(once(connect(Number(port), host), 'connect')).rejects.toThrow(
      'ECONNREFUSED',
    );
  }, 30_000);
});
