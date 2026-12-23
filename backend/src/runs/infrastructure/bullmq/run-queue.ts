import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue, Worker, type Processor } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../platform/redis/redis.module.js';
import type { RunJob } from '../../application/run-types.js';
import { runsConfig } from '../../runs.config.js';

// each connector's runs wait in a queue of their own
export const runQueueName = (connectorId: string) => `runs-${connectorId}`;

const RUN = 'run';

// how long a job's lock lasts unless its worker renews it
export const LOCK_MS = 30_000;

// The built-in connectors' queues in BullMQ: one per connector, on the
// app's Redis client. A run's job is its run's id, so one run is queued
// once. Jobs leave Redis as they end: their history is the Run table's.
@Injectable()
export class RunQueue implements OnApplicationShutdown {
  private readonly queues = new Map<string, Queue<RunJob>>();

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  queue(connectorId: string) {
    let queue = this.queues.get(connectorId);
    if (!queue) {
      queue = new Queue<RunJob>(runQueueName(connectorId), {
        connection: this.redis,
        defaultJobOptions: {
          // one try: a run whose lease ran out goes back by BullMQ's
          // stalled check, its tries counted by the run
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      });
      this.queues.set(connectorId, queue);
    }
    return queue;
  }

  // A worker that runs a built-in connector's jobs itself
  processor(connectorId: string, process: Processor<RunJob>) {
    return new Worker<RunJob>(runQueueName(connectorId), process, {
      connection: this.redis,
      // renewed by the worker while the run goes; BullMQ never fails a
      // stalled one before the run's own count of tries does
      lockDuration: LOCK_MS,
      maxStalledCount: this.config.maxAttempts + 1,
      concurrency: this.config.concurrency,
    });
  }

  async add(connectorId: string, job: RunJob, delayMs: number) {
    await this.queue(connectorId).add(RUN, job, {
      jobId: job.runId,
      delay: delayMs,
    });
  }

  async gone(connectorId: string, jobId: string) {
    const queue = this.queue(connectorId);
    const state = await queue.getJobState(jobId);
    if (state === 'completed' || state === 'failed') {
      await queue.remove(jobId);
      return true;
    }
    return state === 'unknown';
  }

  async onApplicationShutdown() {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
