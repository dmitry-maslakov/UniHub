import { Injectable } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { RunSchedules } from '../../application/ports.js';
import { Runs } from '../../application/runs.js';

// The hub's schedule of runs: a job scheduler per connection (by its id)
// adds a tick on its schedule, which asks for a run of it. A tick is
// skipped while the connection has a run waiting or going.
export const RUN_SCHEDULES_QUEUE = 'run-schedules';
const TICK = 'tick';

interface Tick {
  connectionId: string;
}

@Injectable()
export class BullmqRunSchedules extends RunSchedules {
  constructor(
    @InjectQueue(RUN_SCHEDULES_QUEUE) private readonly queue: Queue<Tick>,
  ) {
    super();
  }

  async set(connectionId: string, repeat: { every: number; offset: number }) {
    await this.queue.upsertJobScheduler(connectionId, repeat, {
      name: TICK,
      data: { connectionId },
    });
  }

  async remove(connectionId: string) {
    await this.queue.removeJobScheduler(connectionId);
  }

  async keepOnly(connectionIds: readonly string[]) {
    const wanted = new Set(connectionIds);
    for (const { key } of await this.queue.getJobSchedulers())
      if (!wanted.has(key)) await this.queue.removeJobScheduler(key);
  }
}

@Processor(RUN_SCHEDULES_QUEUE)
export class RunScheduleTicks extends WorkerHost {
  constructor(private readonly runs: Runs) {
    super();
  }

  async process({ data }: Job<Tick>) {
    return (await this.runs.request(data.connectionId, 'schedule'))?.id ?? null;
  }
}
