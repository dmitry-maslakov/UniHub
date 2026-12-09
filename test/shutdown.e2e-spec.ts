import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Module } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  Aggregator,
  Connector,
  CONTENT_REFERENCED,
  type ConnectsSource,
  type HandlesMessages,
  type Message,
  type RunContext,
} from '@app/plugin-sdk';
import * as catalog from '../src/catalog/contracts.js';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PluginsOutboxTransport } from '../src/processing/contracts.js';
import type { PluginJob } from '../src/processing/application/plugin-job.js';
import { PLUGINS_QUEUE } from '../src/processing/infrastructure/plugins.queue.js';
import { runQueueName } from '../src/runs/infrastructure/bullmq/run-queues.js';
import { bootApp } from './app.js';
import { testEnv } from './env.js';
import { fakeManifest } from './fake-plugins.js';
import { connectionOf, runsOf } from './runs.js';

const marker = 'shutdown-test';

@Aggregator({ name: 'slow-feed', topics: [CONTENT_REFERENCED] })
@Injectable()
class SlowAggregator implements HandlesMessages<typeof CONTENT_REFERENCED> {
  started = false;

  async handle(message: Message<typeof CONTENT_REFERENCED>) {
    if (message.payload.hash === marker) this.started = true;
    await sleep(1_500);
  }
}

const endless = { ...fakeManifest, connector: 'shutdown-endless' };

// a run that would go on for as long as nobody stops it
@Connector({ manifest: endless })
@Injectable()
class EndlessConnector implements ConnectsSource {
  running = false;
  stopped = false;

  async configure() {
    return { error: 'no' };
  }

  async sync(run: RunContext) {
    this.running = true;
    await once(run.signal, 'abort');
    this.stopped = true;
    run.signal.throwIfAborted();
  }
}

@Module({ providers: [SlowAggregator, EndlessConnector] })
class ShutdownPluginsModule {}

describe('shutdown', () => {
  it('lets a running job finish, and puts a run it stops back to wait', async () => {
    const app = await bootApp({ imports: [ShutdownPluginsModule] });

    const connectionId = await connectionOf(app, { manifest: endless });
    app.get(EventBus).publish(new RunRequestedEvent(connectionId, 'manual'));
    await app.get(PluginsOutboxTransport, { strict: false }).publish({
      id: `${marker}-${Date.now()}`,
      // catalog's topic, which the transport makes the sdk's message of
      topic: catalog.CONTENT_REFERENCED,
      payload: { hash: marker },
    } as never);
    const slow = app.get(SlowAggregator);
    const endlessRun = app.get(EndlessConnector);
    await vi.waitFor(
      () => {
        expect(slow.started).toBe(true);
        expect(endlessRun.running).toBe(true);
      },
      { timeout: 10_000 },
    );

    await app.close();

    expect(endlessRun.stopped).toBe(true);
    const redis = new Redis(testEnv.REDIS_URL, { maxRetriesPerRequest: null });
    // the aggregator's job's end was recorded in redis, not left active to
    // run again
    const plugins = new Queue<PluginJob>(PLUGINS_QUEUE, { connection: redis });
    const jobs = (await plugins.getJobs()).filter(
      ({ data }) =>
        data.kind === 'handle' &&
        data.aggregator === 'slow-feed' &&
        (data.message.payload as { hash?: string }).hash === marker,
    );
    expect(await Promise.all(jobs.map((job) => job.getState()))).toEqual([
      'completed',
    ]);
    // the run waits again, for the next worker up
    const reader = await bootApp({ role: 'api' });
    const [run] = await runsOf(reader, connectionId);
    await reader.close();
    expect(run.status).toBe('queued');
    const runs = new Queue(runQueueName(endless.connector), {
      connection: redis,
    });
    expect(await runs.getJobState(run.id)).toBe('delayed');
    await plugins.close();
    await runs.close();
    await redis.quit();
  }, 30_000);
});
