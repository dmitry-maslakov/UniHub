import { Injectable } from '@nestjs/common';
import { stableHash } from '@app/connector-kit';
import type { Json } from '@app/kernel';
import {
  RunWriter,
  type FinishInput,
  type RunCtx,
} from '../../catalog/contracts.js';
import { RunLostError } from '../domain/errors.js';
import { hashOfToken, isRunToken } from '../domain/run-token.js';
import { RunRepository, runState } from '../domain/run.js';
import {
  ConnectionsPort,
  OpenedLeases,
  RunMetrics,
  RunQueue,
} from './ports.js';
import { ctxOf } from './runs.js';

// How a going run's lease is held: by its job's lock (a run the hub
// assigned a connector outside it), apart (one the connector opened), or by
// the hub's own worker (one in process)
export type RunLease =
  | { kind: 'job'; jobId: string; lockToken: string }
  | { kind: 'opened'; runId: string }
  | { kind: 'process' };

// a going run, as its calls write: who as (the writer's RunCtx), and its
// lease
export interface RunSession {
  ctx: RunCtx;
  connectorId: string;
  lease: RunLease;
  // the hash of its token, for a run outside the hub
  tokenHash?: string;
}

export interface SessionFinish extends FinishInput {
  // the hash of the state the run began with (stableHash): its Finish is
  // refused when the connection's state moved on since
  expectedState?: string;
}

// sessions kept in memory, so a run's every call doesn't look its run up
const CACHED = 1_000;

// A run's calls (connectors-v3.md, §8): the run its token names, while it
// goes, each call renewing its lease; and its Finish, which ends it. The
// transports write through RunWriter with the session's ctx, so a token
// writes to its own connection alone.
@Injectable()
export class RunSessions {
  // by the token's hash
  private readonly cache = new Map<string, RunSession>();

  constructor(
    private readonly runs: RunRepository,
    private readonly queue: RunQueue,
    private readonly leases: OpenedLeases,
    private readonly connections: ConnectionsPort,
    private readonly writer: RunWriter,
    private readonly metrics: RunMetrics,
  ) {}

  // The run a token gives, its lease renewed. RunLostError for a token of
  // no run, of one that ended, or whose lease ran out
  async open(token: string): Promise<RunSession> {
    if (!isRunToken(token)) throw new RunLostError('no run has that token');
    const hash = hashOfToken(token);
    const session = this.cache.get(hash) ?? (await this.find(hash));
    if (!(await this.renew(session))) {
      this.cache.delete(hash);
      throw new RunLostError('its lease ran out');
    }
    return session;
  }

  // The run's Finish (RunWriter.finish), then the run ended as it says and
  // its lease let go of. RunLostError when the connection's state isn't
  // the one the run began with
  async finish(session: RunSession, input: SessionFinish) {
    const { ctx } = session;
    if (input.expectedState !== undefined) {
      const connection = await this.connections.connection(ctx.connectionId);
      if (
        stableHash(runState(connection?.state ?? null)) !== input.expectedState
      )
        throw new RunLostError("its connection's state moved on");
    }
    const { expectedState: _, ...finish } = input;
    const { partial } = await this.writer.finish(ctx, {
      ...finish,
      state: finish.state as Json,
    });
    const run = await this.runs.find(ctx.runId);
    if (run?.active) {
      const was = run.snapshot.status;
      run.finish(partial, new Date());
      if (await this.runs.save(run, was))
        this.metrics.ended(session.connectorId, run.snapshot.status);
    }
    await this.release(session);
  }

  private async find(hash: string): Promise<RunSession> {
    const run = await this.runs.byTokenHash(hash);
    if (run?.snapshot.status !== 'running')
      throw new RunLostError('no run going has that token');
    const connection = await this.connections.connection(
      run.snapshot.connectionId,
    );
    const runner =
      connection && (await this.connections.runner(connection.connectorId));
    if (!connection || !runner)
      throw new RunLostError('its connection is gone');
    const { jobId } = run.snapshot;
    const session: RunSession = {
      ctx: ctxOf(run, connection, runner),
      connectorId: runner.id,
      lease: jobId
        ? { kind: 'job', jobId, lockToken: hash }
        : { kind: 'opened', runId: run.id },
      tokenHash: hash,
    };
    this.cache.set(hash, session);
    if (this.cache.size > CACHED)
      this.cache.delete(this.cache.keys().next().value!);
    return session;
  }

  private renew({ connectorId, lease }: RunSession) {
    switch (lease.kind) {
      case 'job':
        return this.queue.extend(connectorId, lease.jobId, lease.lockToken);
      case 'opened':
        return this.leases.renew(lease.runId);
      case 'process':
        return Promise.resolve(true);
    }
  }

  private async release({ connectorId, lease, tokenHash }: RunSession) {
    if (tokenHash) this.cache.delete(tokenHash);
    if (lease.kind === 'job')
      await this.queue.done(connectorId, lease.jobId, lease.lockToken);
    else if (lease.kind === 'opened') await this.leases.release(lease.runId);
  }
}
