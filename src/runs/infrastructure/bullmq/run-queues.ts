import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Job, Queue, Worker, type Processor } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../platform/redis/redis.module.js';
import {
  RunQueue,
  type LeasedJob,
  type RunJob,
} from '../../application/ports.js';
import { runsConfig } from '../../runs.config.js';

// each connector's runs wait in a queue of their own
export const runQueueName = (connectorId: string) => `runs-${connectorId}`;

const RUN = 'run';

// how often a long poll looks for a job: BullMQ's blocking wait serves one
// caller of a worker at a time
const POLL_MS = 1_000;

// a lock token is a run token's sha256: the job's lock is the run's lease
// (connectors-v3 plan, Исполнение)

// The connectors' queues in BullMQ, made as connectors come: one per
// connector, so a pull connector takes its own runs only (a worker's
// getNextJob), on the app's Redis client. A run's job is its run's id, so
// one run is queued once. Jobs leave Redis as they end: their history is
// the Run table's.
@Injectable()
export class BullmqRunQueues extends RunQueue implements OnApplicationShutdown {
  private readonly queues = new Map<string, Queue<RunJob>>();
  private readonly takers = new Map<string, Worker<RunJob>>();

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {
    super();
  }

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

  // Options of every worker of a connector's queue: a job's lock lasts the
  // lease, and BullMQ never fails a stalled one before the run's own count
  // of tries does
  workerOptions() {
    return {
      connection: this.redis,
      lockDuration: this.config.leaseMs,
      maxStalledCount: this.config.maxAttempts + 1,
    };
  }

  // A worker that takes jobs when asked (getNextJob), for a connector
  // outside the hub: its stalled check, where one runs, puts back a job
  // whose lease ran out
  taker(connectorId: string) {
    let taker = this.takers.get(connectorId);
    if (!taker) {
      taker = new Worker<RunJob>(runQueueName(connectorId), undefined, {
        ...this.workerOptions(),
        autorun: false,
      });
      this.takers.set(connectorId, taker);
    }
    return taker;
  }

  // A worker that runs a built-in connector's jobs itself
  processor(connectorId: string, process: Processor<RunJob>) {
    return new Worker<RunJob>(runQueueName(connectorId), process, {
      ...this.workerOptions(),
      // renewed by the worker while the run goes
      lockDuration: 30_000,
      concurrency: this.config.concurrency,
    });
  }

  async add(connectorId: string, job: RunJob, delayMs: number) {
    await this.queue(connectorId).add(RUN, job, {
      jobId: job.runId,
      delay: delayMs,
    });
  }

  async take(
    connectorId: string,
    lockToken: string,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<LeasedJob | null> {
    const until = Date.now() + waitMs;
    const taker = this.taker(connectorId);
    for (;;) {
      const job = await taker.getNextJob(lockToken, { block: false });
      if (job) return { ...job.data, jobId: job.id! };
      const left = until - Date.now();
      if (left <= 0 || signal.aborted || taker.closing) return null;
      try {
        await sleep(Math.min(POLL_MS, left), undefined, { signal });
      } catch {
        return null;
      }
    }
  }

  async extend(connectorId: string, jobId: string, lockToken: string) {
    // the job's id is all a lock needs
    const job = new Job(this.queue(connectorId), RUN, {} as RunJob, {}, jobId);
    return (await job.extendLock(lockToken, this.config.leaseMs)) === 1;
  }

  async done(connectorId: string, jobId: string, lockToken: string) {
    const job = await Job.fromId<RunJob>(this.queue(connectorId), jobId);
    // gone, or no longer held by this token: nothing to let go of
    await job?.moveToCompleted(null, lockToken, false).catch(() => undefined);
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

  running(connectorId: string) {
    return this.queue(connectorId).getActiveCount();
  }

  async onApplicationShutdown() {
    await Promise.all([...this.takers.values()].map((t) => t.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
