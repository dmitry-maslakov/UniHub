import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Interval, Timeout } from '@nestjs/schedule';
import { DelayedError, type Job, type Worker } from 'bullmq';
import { roleConfig } from '../../../platform/role/role.config.js';
import { Executor } from '../../application/executor.js';
import { Runs } from '../../application/runs.js';
import { RunScheduler } from '../../application/scheduler.js';
import { RunQueue } from './run-queues.js';
import type { RunJob } from '../../application/run-types.js';
import { BuiltinRunners } from '../in-process/sdk-builtin-runners.js';

// how often runs connectors opened and let lapse are looked for
const REAP_MS = 60_000;

// The background work of runs, in a process that runs it (APP_ROLE; the
// scheduler's intervals and timeouts run nowhere else): a worker per
// built-in connector's queue, which runs its jobs in process. At start the
// schedules are set as the connections are, runs whose jobs Redis lost or
// the queue failed queued again; runs connectors opened and let lapse are
// failed every minute.
@Injectable()
export class RunWorkers implements OnModuleDestroy {
  private readonly logger = new Logger(RunWorkers.name);
  private readonly started = new Map<string, Worker<RunJob>>();
  private readonly shutdown = new AbortController();

  constructor(
    private readonly queues: RunQueue,
    private readonly builtin: BuiltinRunners,
    private readonly executor: Executor,
    private readonly runs: Runs,
    private readonly scheduler: RunScheduler,
    @Inject(roleConfig.KEY)
    private readonly role: ConfigType<typeof roleConfig>,
  ) {}

  @Timeout('runs-at-start', 0)
  async atStart() {
    for (const id of this.builtin.names()) this.start(id);
    await this.scheduler.reconcile();
    await this.runs.recover();
  }

  @Interval('runs-opened', REAP_MS)
  reapOpened() {
    return this.runs.reapOpened();
  }

  private start(connectorId: string) {
    const worker = this.queues.processor(connectorId, (job, token, signal) =>
      this.process(connectorId, job, token, signal),
    );
    this.started.set(connectorId, worker);
    worker
      .on('stalled', (runId) => void this.runs.lost(runId).catch(this.warn))
      // another instance may run the job now: this run stops rather than
      // going on alongside it
      .on('lockRenewalFailed', (ids) => {
        for (const id of ids) worker.cancelJob(id, 'its lock was lost');
      })
      .on('error', this.warn)
      // the queue gave up on the job (it broke, it stalled too often): its
      // run ends too, or it would hold its connection for good
      .on('failed', (job, error) => {
        this.logger.error(
          `a run of ${connectorId} broke: ${error.message}`,
          error.stack,
        );
        if (job)
          void this.runs
            .broke(connectorId, job.data.runId, error.message)
            .catch(this.warn);
      });
  }

  // A run let go of (at shutdown, or its lock lost) waits again, taken by
  // the next worker up (BullMQ's way to put a job back: moveToDelayed and
  // DelayedError). One that broke fails, and the 'failed' handler ends it
  private async process(
    connectorId: string,
    job: Job<RunJob>,
    token?: string,
    signal?: AbortSignal,
  ) {
    const stop = AbortSignal.any([
      this.shutdown.signal,
      ...(signal ? [signal] : []),
    ]);
    try {
      await this.executor.execute(connectorId, job.data, stop);
    } catch (error) {
      if (!stop.aborted || !token) throw error;
      await this.runs.lost(job.data.runId);
      await job.moveToDelayed(Date.now(), token);
      throw new DelayedError();
    }
  }

  private readonly warn = (error: Error) =>
    this.logger.warn(`runs' queue: ${error.message}`);

  // Closed here rather than when the queues close, after every module's
  // shutdown: till then they'd go on taking runs. The running ones are let
  // go of at once. An api process started none (APP_ROLE).
  async onModuleDestroy() {
    this.shutdown.abort('the app is shutting down');
    if (!this.role.worker) return;
    await Promise.all([...this.started.values()].map((w) => w.close()));
  }
}
