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
import {
  BuiltinRunners,
  ConnectionsPort,
  type RunJob,
} from '../../application/ports.js';
import { PushRuns } from '../../application/push-runs.js';
import { Runs } from '../../application/runs.js';
import { RunScheduler } from '../../application/scheduler.js';
import { wayOf, type RunWay } from '../../domain/runner.js';
import { BullmqRunQueues } from './run-queues.js';

// how often a worker looks for connectors registered since it started
const REFRESH_MS = 60_000;

// The background work of runs, in a process that runs it (APP_ROLE; the
// scheduler's intervals and timeouts run nowhere else): a worker per
// connector's queue. A built-in connector's runs its jobs in process; a
// push connector's hands them out; and each checks its queue for jobs
// whose lock ran out (the stalled check), which wait to be taken again.
// At start the schedules are set as the connections are, queued runs whose
// jobs Redis lost queued again; runs connectors opened and let lapse are
// failed every minute.
@Injectable()
export class RunWorkers implements OnModuleDestroy {
  private readonly logger = new Logger(RunWorkers.name);
  private readonly started = new Map<string, Worker<RunJob>>();
  private readonly shutdown = new AbortController();

  constructor(
    private readonly queues: BullmqRunQueues,
    private readonly connections: ConnectionsPort,
    private readonly builtin: BuiltinRunners,
    private readonly executor: Executor,
    private readonly push: PushRuns,
    private readonly runs: Runs,
    private readonly scheduler: RunScheduler,
    @Inject(roleConfig.KEY)
    private readonly role: ConfigType<typeof roleConfig>,
  ) {}

  @Timeout('runs-at-start', 0)
  async atStart() {
    await this.refresh();
    await this.scheduler.reconcile();
    await this.runs.requeue();
  }

  // the built-in connectors found here, and the external ones registered
  // or described since
  @Interval('runs-workers', REFRESH_MS)
  async refresh() {
    for (const id of this.builtin.names())
      if (!this.started.has(id)) this.start(id, 'in-process');
    for (const runner of await this.connections.runners())
      if (!this.started.has(runner.id) && wayOf(runner) !== 'in-process')
        this.start(runner.id, wayOf(runner));
  }

  @Interval('runs-opened', REFRESH_MS)
  reapOpened() {
    return this.runs.reapOpened();
  }

  private start(connectorId: string, way: RunWay) {
    const worker =
      way === 'in-process'
        ? this.queues.processor(connectorId, (job, token, signal) =>
            this.process(connectorId, job, token, signal),
          )
        : this.queues.taker(connectorId);
    this.started.set(connectorId, worker);
    worker
      .on('stalled', (runId) => void this.runs.lost(runId).catch(this.warn))
      // another instance may run the job now: this run stops rather than
      // going on alongside it
      .on('lockRenewalFailed', (ids) => {
        for (const id of ids) worker.cancelJob(id, 'its lock was lost');
      })
      .on('error', this.warn)
      .on('failed', (job, error) =>
        this.logger.error(
          `a run of ${connectorId} broke: ${error.message}`,
          error.stack,
        ),
      );
    if (way !== 'in-process') void worker.startStalledCheckTimer();
    if (way === 'push')
      void this.push.dispatch(connectorId, this.shutdown.signal);
  }

  // A run let go of at shutdown waits again, taken by the next worker up
  // (BullMQ's way to put a job back: moveToDelayed and DelayedError)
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
      if (!this.shutdown.signal.aborted || !token) throw error;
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
