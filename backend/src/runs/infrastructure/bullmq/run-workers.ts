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
import { LOCK_MS, RunQueue } from './run-queue.js';
import type { RunJob } from '../../application/run-types.js';
import { BuiltinRunners } from '../in-process/builtin-runners.js';

// how often runs that were lost, or that connectors opened and let lapse,
// are looked for
const REAP_MS = 60_000;

// The background work of runs, in a process that runs it (APP_ROLE; the
// scheduler's intervals and timeouts run nowhere else): a worker per
// built-in connector's queue, which runs its jobs in process. At start the
// schedules are set as the connections are. Every minute runs whose jobs
// Redis lost or the queue failed are queued again, and runs connectors
// opened and let lapse are failed.
@Injectable()
export class RunWorkers implements OnModuleDestroy {
  private readonly logger = new Logger(RunWorkers.name);
  private readonly started = new Map<string, Worker<RunJob>>();
  private readonly shutdown = new AbortController();
  // the runs going in this process, each with what stops it
  private readonly going = new Map<string, AbortController>();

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
  }

  @Interval('runs-recovered', REAP_MS)
  recover() {
    return this.runs.recover();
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
      // its worker is gone: the job waits again, and whoever takes it takes
      // the run as it is
      .on('stalled', (runId) =>
        this.logger.warn(`run ${runId} of ${connectorId} stalled`),
      )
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
          `run ${job?.id} of ${connectorId} broke: ${error.message}`,
          error.stack,
        );
        if (job)
          void this.runs
            .broke(connectorId, job.data.runId, error.message)
            .catch((failure: Error) =>
              this.logger.error(
                `the end of run ${job.data.runId} of ${connectorId} wasn't saved`,
                failure.stack,
              ),
            );
      });
  }

  // A run let go of at shutdown waits again, taken by the next worker up
  // (BullMQ's way to put a job back: moveToDelayed and DelayedError). One
  // whose lock was lost only stops: its job is no longer this worker's, and
  // another may have taken the run. One that broke fails, and the 'failed'
  // handler ends it. BullMQ knows a worker's jobs by their ids alone, so a
  // job this process takes again while its run is still stopping would lose
  // its lock as that one ends: it waits for as long as a lock lasts instead
  private async process(
    connectorId: string,
    job: Job<RunJob>,
    token?: string,
    signal?: AbortSignal,
  ) {
    const { runId } = job.data;
    const before = this.going.get(runId);
    if (before) {
      before.abort('its lock was lost');
      await job.moveToDelayed(Date.now() + LOCK_MS, token);
      throw new DelayedError();
    }
    const taken = new AbortController();
    this.going.set(runId, taken);
    const lockLost = AbortSignal.any([
      taken.signal,
      ...(signal ? [signal] : []),
    ]);
    const stop = AbortSignal.any([this.shutdown.signal, lockLost]);
    try {
      await this.executor.execute(connectorId, job.data, stop);
    } catch (error) {
      const letGo = this.shutdown.signal.aborted && !lockLost.aborted;
      if (!letGo || !token) throw error;
      await this.runs.lost(runId);
      await job.moveToDelayed(Date.now(), token);
      throw new DelayedError();
    } finally {
      this.going.delete(runId);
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
