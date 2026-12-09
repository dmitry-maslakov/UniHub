import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { RunGrantSchema, type RunGrant } from '@app/connector-kit';
import type { RunCtx } from '../../catalog/contracts.js';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
} from '../domain/errors.js';
import { newRunToken } from '../domain/run-token.js';
import {
  notBefore,
  Run,
  RunRepository,
  runState,
  type RunStatus,
  type RunTrigger,
} from '../domain/run.js';
import { hubStarts, type Runner } from '../domain/runner.js';
import { runsConfig } from '../runs.config.js';
import {
  ConnectionsPort,
  OpenedLeases,
  RunMetrics,
  RunQueue,
  type RunConnection,
  type RunJob,
} from './ports.js';

// a run taken: it goes now, for its connection, as the writer writes it
export interface Taken {
  run: Run;
  connection: RunConnection;
  runner: Runner;
  ctx: RunCtx;
}

const json = (value: unknown) => JSON.stringify(value);

// The runs of connections (connectors-v3.md, §8): the hub's, asked for on
// a schedule or by someone and queued in their connector's queue, taken
// from it by the connector (NextRun), handed to it (Sync) or run in
// process; and the connector's own (OpenRun). Every run is a row of one
// table, whichever way it went: one status and one history for all. A
// connection has one run waiting or going at a time.
@Injectable()
export class Runs {
  private readonly logger = new Logger(Runs.name);

  constructor(
    private readonly runs: RunRepository,
    private readonly queue: RunQueue,
    private readonly leases: OpenedLeases,
    private readonly connections: ConnectionsPort,
    private readonly metrics: RunMetrics,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  // A run of the connection, as the hub asks for one (its schedule,
  // someone's "sync now", a configure): queued in its connector's queue,
  // to start no sooner than the source told the last run to come back.
  // None for a connection that reads nothing now, of a connector that
  // starts its own runs, or with one waiting or going already: that one
  // stands
  async request(connectionId: string, trigger: RunTrigger) {
    const connection = await this.connections.connection(connectionId);
    if (connection?.status !== 'active') return null;
    const runner = await this.connections.runner(connection.connectorId);
    if (!runner || !hubStarts(runner)) return null;
    const now = new Date();
    const last = await this.runs.lastEnded(connectionId);
    const run = Run.queue(connectionId, trigger, now);
    try {
      await this.runs.add(run);
    } catch (error) {
      if (error instanceof RunActiveError) return null;
      throw error;
    }
    const after = notBefore(last?.snapshot ?? null, now);
    await this.queue.add(
      runner.id,
      { runId: run.id, connectionId },
      after ? after.getTime() - now.getTime() : 0,
    );
    return run;
  }

  // A job the queue handed out, taken: its run goes, with the token a run
  // outside the hub calls with (its hash), none for one in process. Null
  // for a run that's gone or over, of a connection that reads nothing now
  // (cancelled), of another connector, or taken too often (failed): its
  // job is done with
  async take(
    connectorId: string,
    job: RunJob,
    tokenHash: string | null,
  ): Promise<Taken | null> {
    const run = await this.runs.find(job.runId);
    if (!run?.active) return null;
    const was = run.snapshot.status;
    const now = new Date();
    const connection = await this.connections.connection(
      run.snapshot.connectionId,
    );
    const runner = await this.connections.runner(connectorId);
    if (
      !connection ||
      !runner ||
      connection.status !== 'active' ||
      connection.connectorId !== connectorId
    ) {
      run.cancel(now);
      await this.saveEnded(connectorId, run, was);
      return null;
    }
    if (!run.take(tokenHash, now, this.config.maxAttempts)) {
      await this.saveEnded(connectorId, run, was);
      return null;
    }
    if (!(await this.runs.save(run, was))) return null;
    return { run, connection, runner, ctx: ctxOf(run, connection, runner) };
  }

  // NextRun: the next run the hub assigned the connector, waiting for one
  // up to `waitMs` (RUN_LONG_POLL_SECONDS at most), or till `signal`
  // aborts (the connector went). Null when none came
  async next(
    connectorId: string,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<RunGrant | null> {
    const until = Date.now() + Math.min(waitMs, this.config.longPollMs);
    while (!signal.aborted) {
      const { token, hash } = newRunToken();
      const job = await this.queue.take(
        connectorId,
        hash,
        Math.max(0, until - Date.now()),
        signal,
      );
      if (!job) return null;
      const taken = await this.take(connectorId, job, hash);
      if (taken) return grantOf(taken, token, this.deadline());
      await this.queue.done(connectorId, job.jobId, hash);
    }
    return null;
  }

  // OpenRun: a run the connector decided on, in the same table, of a
  // connection of its own that reads now, unless one waits or goes
  // (RunActiveError). Its lease is renewed by its calls
  async open(connectorId: string, connectionId: string): Promise<RunGrant> {
    const connection = await this.connections.connection(connectionId);
    const runner = await this.connections.runner(connectorId);
    if (!connection || !runner || connection.connectorId !== connectorId)
      throw new NoRunnableConnectionError(connectionId);
    if (connection.status !== 'active')
      throw new ConnectionInactiveError(connectionId);
    const { token, hash } = newRunToken();
    const run = Run.open(connectionId, hash, new Date());
    await this.runs.add(run);
    await this.leases.hold(run.id);
    return grantOf(
      { run, connection, runner, ctx: ctxOf(run, connection, runner) },
      token,
      this.deadline(),
    );
  }

  // Connections: the connector's connections that read now, for one that
  // decides whom to visit; no secrets, no owners
  async connectionsOf(connectorId: string) {
    return (await this.connections.connectionsOf(connectorId))
      .filter((c) => c.status === 'active')
      .map(({ id, kind, settings }) => ({ id, kind, settings }));
  }

  // its lease ran out: it waits to be taken again
  async lost(runId: string) {
    const run = await this.runs.find(runId);
    if (!run) return;
    const was = run.snapshot.status;
    run.lost();
    await this.runs.save(run, was);
  }

  // The hub can't go on with it: the connector didn't take it, it broke
  // before its Finish, the queue gave up on it. A job held by its token is
  // done with
  async broke(connectorId: string, runId: string, message: string) {
    const run = await this.runs.find(runId);
    if (!run?.active) return;
    const { jobId, tokenHash, status } = run.snapshot;
    run.fail(message.slice(0, 1000), new Date());
    await this.saveEnded(connectorId, run, status);
    if (jobId && tokenHash)
      await this.queue.done(connectorId, jobId, tokenHash);
  }

  // Runs of a queue whose jobs are out of their queues' work (Redis lost
  // them, the hub stopped between the row and the job, the queue failed
  // one while its row went on): waiting again, their jobs queued again. A
  // run going with no job would hold its connection for good
  async recover() {
    for (const run of await this.runs.ofJobs()) {
      const { connectionId, jobId, status } = run.snapshot;
      const connection = await this.connections.connection(connectionId);
      if (!connection || !jobId) continue;
      if (!(await this.queue.gone(connection.connectorId, jobId))) continue;
      if (status === 'running') {
        run.lost();
        if (!(await this.runs.save(run, status))) continue;
      }
      await this.queue.add(
        connection.connectorId,
        { runId: run.id, connectionId: connection.id },
        0,
      );
    }
  }

  // runs connectors opened that called the hub for none of their lease:
  // failed, as the connector will open another when it decides to. The
  // reaper only looks at a lease: renewing it would keep a silent run
  // going, and its connection blocked, for good
  async reapOpened() {
    for (const run of await this.runs.opened()) {
      if (await this.leases.held(run.id)) continue;
      const connection = await this.connections.connection(
        run.snapshot.connectionId,
      );
      const was = run.snapshot.status;
      run.fail('it called the hub for none of its lease', new Date());
      await this.saveEnded(connection?.connectorId ?? '', run, was);
      await this.leases.release(run.id);
    }
  }

  // when a lease taken now runs out, unless the run's calls renew it
  private deadline() {
    return new Date(Date.now() + this.config.leaseMs);
  }

  private async saveEnded(connectorId: string, run: Run, was: RunStatus) {
    if (!(await this.runs.save(run, was))) return;
    this.metrics.ended(connectorId, run.snapshot.status);
    if (run.snapshot.status === 'failed')
      this.logger.warn(
        `a run of ${connectorId} failed: ${run.snapshot.failMessage}`,
      );
  }
}

// who the run writes as: its connection, in its space
export const ctxOf = (
  run: Run,
  connection: RunConnection,
  runner: Runner,
): RunCtx => ({
  runId: run.id,
  connectionId: connection.id,
  space: connection.space,
  trusted: connection.trusted,
  topType: runner.manifest?.topType ?? '',
});

// The run as the connector gets it: its token, the connection with its
// secrets and the state its last run saved (none before), and when its
// lease runs out unless its calls renew it
const grantOf = (
  { run, connection }: Taken,
  token: string,
  deadline: Date,
): RunGrant => {
  const state = runState(connection.state);
  return create(RunGrantSchema, {
    runId: run.id,
    token,
    connection: {
      id: connection.id,
      kind: connection.kind,
      settingsJson: json(connection.settings),
      secretsJson: json(connection.secrets),
      stateJson: state === null ? '' : json(state),
    },
    deadline: timestampFromDate(deadline),
  });
};
