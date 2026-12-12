import { setTimeout as sleep } from 'node:timers/promises';
import {
  Inject,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { PrismaHealthIndicator } from '@nestjs/terminus';
import type { Meter } from '@opentelemetry/api';
import { Worker, type Job, type Queue } from 'bullmq';
import { PrismaService } from '../../platform/database/prisma.service.js';
import { METER } from '../../platform/metrics/metrics.module.js';
import { roleConfig } from '../../platform/role/role.config.js';
import { ModelUnavailableError } from '@app/plugin-sdk';
import type { PluginJob } from '../application/plugin-job.js';
import { ProcessContent } from '../application/process-content.js';
import { MODELS_QUEUE } from './models.queue.js';
import { pendingJobs } from './models.pending.js';
import { OUTAGE_PAUSE_MS, PAUSING } from './pausing.worker.js';
import { PluginJobsWorker } from './plugin-jobs.worker.js';

// how often a run looks for work left
export const DRAIN_POLL_MS = 5_000;

// A job whose model is away this many times running is the job's own failure
// (a picture that crashes the server), not an outage: it fails like any other,
// so it can't hold the queue for ever.
export const MAX_UNAVAILABLE = 10;

// The heavy processors' worker, one job at a time (a model takes the memory
// of one), only in a process with APP_ROLE=models. BullRegistrar registers
// every @Processor of an app whole, so this one isn't: it makes its own
// BullMQ worker where the role says to, and the other roles never read the
// queue.
export class ModelsWorker
  extends PluginJobsWorker
  implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown
{
  private consumer?: Worker<PluginJob>;
  // the job last run, and how many times running its model was away
  private streak = { id: undefined as string | undefined, count: 0 };

  constructor(
    processContent: ProcessContent,
    health: PrismaHealthIndicator,
    prisma: PrismaService,
    @InjectQueue(MODELS_QUEUE) private readonly models: Queue<PluginJob>,
    @Inject(METER) meter: Meter,
    @Inject(roleConfig.KEY)
    private readonly role: ConfigType<typeof roleConfig>,
  ) {
    super(processContent, health, prisma, models, meter);
  }

  // once every module is up, as the registrar starts the others: a job
  // taken before the query handlers are registered would fail
  onApplicationBootstrap() {
    if (!this.role.models) return;
    this.consumer = new Worker<PluginJob>(
      MODELS_QUEUE,
      (job, token) => this.process(job, token),
      { connection: this.models.opts.connection, concurrency: 1, ...PAUSING },
    )
      .on('completed', (job) => this.countCompleted(job))
      .on('failed', async (job, error) => {
        this.countFailed(job);
        await this.failed(job, error);
      })
      .on('stalled', (id) => this.stalled(id))
      .on('error', (error) => this.logger.error(error.message, error.stack));
  }

  // resolves once the queue has nothing waiting, active or delayed, or at
  // shutdown
  async drained() {
    while (!this.shutdown.signal.aborted) {
      if ((await pendingJobs(this.models)) === 0) return true;
      await sleep(DRAIN_POLL_MS, undefined, {
        signal: this.shutdown.signal,
      }).catch(() => {});
    }
    return false;
  }

  protected work(job: Job<PluginJob>, signal: AbortSignal) {
    const { data } = job;
    if (data.kind !== 'process')
      throw new Error(`a ${data.kind} job in models`);
    return this.counting(job, () => this.processContent.run(data, signal));
  }

  private async counting(job: Job<PluginJob>, run: () => Promise<unknown>) {
    if (this.streak.id !== job.id) this.streak = { id: job.id, count: 0 };
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof ModelUnavailableError)) throw err;
      if (++this.streak.count < MAX_UNAVAILABLE) throw err;
      throw new Error(
        `job ${job.id}: the model was away ${MAX_UNAVAILABLE} times running (${err.message})`,
        { cause: err },
      );
    }
  }

  // a model that can't be reached pauses the queue like the database away
  protected async away(err: unknown) {
    return err instanceof ModelUnavailableError || super.away(err);
  }

  protected outage(err: unknown) {
    this.logger.warn(
      `the database or a model is away (job ${this.streak.id}: ${err instanceof Error ? err.message : String(err)}), models wait ${OUTAGE_PAUSE_MS / 1000} s`,
    );
  }

  // a job being run goes back to wait, as the plugins' do
  onModuleDestroy() {
    this.shutdown.abort('the app is shutting down');
  }

  async onApplicationShutdown() {
    await this.consumer?.close();
  }
}
