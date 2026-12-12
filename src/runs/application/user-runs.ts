import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import pRetry from 'p-retry';
import type { Json } from '@app/kernel';
import { RunWriter, type RunCtx } from '../../catalog/contracts.js';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
} from '../domain/errors.js';
import { Run, runState } from '../domain/run.js';
import { runsConfig } from '../runs.config.js';
import { RunSessions, type RunSession } from './run-sessions.js';
import { ctxOf } from './runs.js';
import { RunConnections } from '../infrastructure/connections.adapter.js';
import { RunMetrics } from '../infrastructure/otel-run-metrics.js';
import { RunRepository } from '../infrastructure/prisma-run.repository.js';
import { OpenedLeases } from '../infrastructure/redis-opened-leases.js';

// A user's write to a connection of their own (an upload, a folder
// renamed), as a run of its own (connectors-v3.md, §8): one row of the Run
// table like any other, trigger `user`, going in the hub's process over
// the same RunWriter a connector's run writes through, so what a write
// does to the catalog (its events, processing, the search index) is what
// any run's does. A connection has one run going at a time: a write waits
// for the one going to end, up to RUN_USER_WAIT_SECONDS, then is refused
// as a run is (RunActiveError). The run holds a lease as one a connector
// opened does, renewed while it writes, so one the hub dropped midway (it
// stopped) is failed by the reaper once its lease runs out.
@Injectable()
export class UserRuns {
  constructor(
    private readonly runs: RunRepository,
    private readonly leases: OpenedLeases,
    private readonly connections: RunConnections,
    private readonly sessions: RunSessions,
    private readonly writer: RunWriter,
    private readonly metrics: RunMetrics,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  // `write` with the run's RunCtx, then the run finished; one that throws
  // fails the run, with what it wrote kept (the writer's calls are each a
  // transaction), and throws on. NoRunnableConnectionError for a
  // connection gone, ConnectionInactiveError for one that reads nothing
  async run<T>(
    connectionId: string,
    write: (ctx: RunCtx) => Promise<T>,
  ): Promise<T> {
    const connection = await this.connections.connection(connectionId);
    const runner =
      connection && (await this.connections.runner(connection.connectorId));
    if (!connection || !runner)
      throw new NoRunnableConnectionError(connectionId);
    if (connection.status !== 'active')
      throw new ConnectionInactiveError(connectionId);
    const run = await this.start(connectionId);
    const session: RunSession = {
      ctx: ctxOf(run, connection, runner),
      connectorId: runner.id,
    };
    // a user's write keeps the state the connector's runs left
    const state = (runState(connection.state) ?? {}) as Json;
    let result: T;
    const renewing = this.renewing(run.id);
    try {
      result = await write(session.ctx);
    } catch (error) {
      clearInterval(renewing);
      await this.failed(session, run, state, error);
      throw error;
    }
    clearInterval(renewing);
    await this.sessions.finish(session, { state });
    return result;
  }

  // The run's lease renewed while it writes, as a connector's calls renew
  // theirs (RunSessions): a third of the lease at a time, so a long write
  // (a large file's bytes, a folder moved with thousands in it) isn't
  // failed by the reaper midway
  private renewing(runId: string) {
    const timer = setInterval(() => {
      // one that fails only leaves the lease shorter
      this.leases.renew(runId).catch(() => undefined);
    }, this.config.leaseMs / 3);
    timer.unref();
    return timer;
  }

  // the run, once no other goes on the connection
  private async start(connectionId: string) {
    return pRetry(
      async () => {
        const run = Run.forUser(connectionId, new Date());
        await this.runs.add(run);
        await this.leases.hold(run.id);
        return run;
      },
      {
        retries: Number.POSITIVE_INFINITY,
        factor: 1.5,
        minTimeout: 50,
        maxTimeout: 1_000,
        maxRetryTime: this.config.userWaitMs,
        unref: true,
        shouldRetry: ({ error }) => error instanceof RunActiveError,
      },
    );
  }

  // What was written is kept, the connection's caches of access let go of
  // as at a Finish (a partial one: it applies nothing it left), and the
  // run failed with the error's words
  private async failed(
    session: RunSession,
    run: Run,
    state: Json,
    error: unknown,
  ) {
    try {
      await this.writer.finish(session.ctx, { state, partial: true });
    } finally {
      const found = await this.runs.find(run.id);
      if (found?.active) {
        const was = found.snapshot.status;
        found.fail(
          String((error as Error)?.message ?? error).slice(0, 1000),
          new Date(),
        );
        if (await this.runs.save(found, was))
          this.metrics.ended(session.connectorId, found.snapshot.status);
      }
      await this.leases.release(run.id);
    }
  }
}
