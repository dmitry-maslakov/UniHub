import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { runsConfig } from '../runs.config.js';
import { ConnectionsPort, RunQueue } from './ports.js';
import { Runs } from './runs.js';

// how long the hub waits before it looks again, with nothing to hand out
// or all its runs going
export const IDLE_MS = 1_000;

// A push connector's runs (connectors-v3.md, §8): the hub takes them from
// the connector's queue as a pull connector would (NextRun), and hands each
// to it (Sync), RUN_CONCURRENCY going at once. A run it doesn't take fails;
// one it took holds its lease by its calls, as a pulled one does.
@Injectable()
export class PushRuns {
  private readonly logger = new Logger(PushRuns.name);

  constructor(
    private readonly runs: Runs,
    private readonly queue: RunQueue,
    private readonly connections: ConnectionsPort,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  // hands runs out till `signal` aborts; a failure (Redis away) waits a
  // moment and goes on
  async dispatch(connectorId: string, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        if (!(await this.pushNext(connectorId, signal)))
          await sleep(IDLE_MS, undefined, { signal });
      } catch (error) {
        if (signal.aborted) return;
        this.logger.error(
          `${connectorId}'s runs not handed out: ${(error as Error).message}`,
        );
        await sleep(IDLE_MS, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  // One run handed out, if one waits and there's room: whether it was
  async pushNext(connectorId: string, signal: AbortSignal) {
    if ((await this.queue.running(connectorId)) >= this.config.concurrency)
      return false;
    const grant = await this.runs.next(connectorId, IDLE_MS, signal);
    if (!grant) return false;
    try {
      await this.connections.push(connectorId, grant);
    } catch (error) {
      await this.runs.broke(
        connectorId,
        grant.runId,
        `the connector did not take the run: ${(error as Error).message}`,
      );
    }
    return true;
  }
}
