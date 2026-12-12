import { OnWorkerEvent } from '@nestjs/bullmq';
import type { PrismaHealthIndicator } from '@nestjs/terminus';
import type { Counter, Meter } from '@opentelemetry/api';
import type { Job, Queue } from 'bullmq';
import type { PrismaService } from '../../platform/database/prisma.service.js';
import { pluginOf, type PluginJob } from '../application/plugin-job.js';
import type { ProcessContent } from '../application/process-content.js';
import { PausingWorker } from './pausing.worker.js';

// What the plugins' and the models' workers share: their jobs counted by
// plugin, and a process job given up for good stored as nothing to read.
export abstract class PluginJobsWorker extends PausingWorker<PluginJob> {
  private readonly jobs: Counter;
  private readonly deadLetters: Counter;

  constructor(
    protected readonly processContent: ProcessContent,
    health: PrismaHealthIndicator,
    prisma: PrismaService,
    queue: Queue<PluginJob>,
    meter: Meter,
  ) {
    super(health, prisma, queue);
    this.jobs = meter.createCounter('unihub.plugin.jobs', {
      description:
        "plugins' jobs by processor, unpacker or aggregator: completed, or failed (tried again while attempts are left)",
    });
    this.deadLetters = meter.createCounter('unihub.plugin.dead_letters', {
      description:
        "plugins' jobs given up for good: out of attempts, or stalled too often",
    });
  }

  protected nameOf(job: Job<PluginJob>) {
    return pluginOf(job.data);
  }

  protected async gaveUp({ data }: Job<PluginJob>) {
    if (data.kind === 'process') await this.processContent.giveUp(data);
  }

  // The decorators wire these for PluginsWorker, a @Processor; ModelsWorker
  // runs its own Worker and calls them by hand (no @Processor, so it would
  // count each job twice). A job paused for an outage or put back at
  // shutdown is neither.
  @OnWorkerEvent('completed')
  countCompleted(job: Job<PluginJob>) {
    this.jobs.add(1, { plugin: pluginOf(job.data), outcome: 'completed' });
  }

  // given up for good as PausingWorker logs it, by finishedOn
  @OnWorkerEvent('failed')
  countFailed(job: Job<PluginJob> | undefined) {
    if (!job) return;
    const plugin = pluginOf(job.data);
    this.jobs.add(1, { plugin, outcome: 'failed' });
    if (job.finishedOn) this.deadLetters.add(1, { plugin });
  }
}
