import type { RunGrant } from '@app/connector-kit';
import { Delivery, RunInitiator, type Manifest } from '@app/connector-kit';
import type { RunCtx } from '../../catalog/contracts.js';
import { RunActiveError } from '../domain/errors.js';
import {
  Run,
  RunRepository,
  type RunState,
  type RunStatus,
} from '../domain/run.js';
import type { Runner } from '../domain/runner.js';
import { runsSettings } from '../runs.config.js';
import {
  ConnectionsPort,
  OpenedLeases,
  RunMetrics,
  RunQueue,
  RunSchedules,
  type ConnectionSummary,
  type LeasedJob,
  type RunConnection,
  type RunJob,
} from './ports.js';

// In-memory stand-ins for runs' ports, as the use cases' specs need them.

export const config = (env: Record<string, string> = {}) =>
  runsSettings.parse(env);

export const manifest = (
  connector: string,
  initiator = RunInitiator.HUB,
  delivery = Delivery.PULL,
) => ({ connector, initiator, delivery, topType: 'course' }) as Manifest;

export const runner = (
  id: string,
  transport: Runner['transport'] = 'grpc',
  initiator = RunInitiator.HUB,
  delivery = Delivery.PULL,
): Runner => ({
  id,
  transport,
  trusted: true,
  confirms: true,
  manifest: manifest(id, initiator, delivery),
});

export const connection = (
  id: string,
  connectorId: string,
  more: Partial<RunConnection> = {},
): RunConnection => ({
  id,
  connectorId,
  kind: 'site',
  space: connectorId,
  trusted: true,
  status: 'active',
  settings: { site: `https://${id}.example.edu` },
  secrets: { token: `secret-${id}` },
  state: {},
  ...more,
});

// runs as saved, a save refused over a status that moved on meanwhile
export class InMemoryRuns extends RunRepository {
  readonly rows = new Map<string, RunState>();

  async add(run: Run) {
    const active = [...this.rows.values()].some(
      (r) =>
        r.connectionId === run.snapshot.connectionId &&
        (r.status === 'queued' || r.status === 'running'),
    );
    if (active) throw new RunActiveError(run.snapshot.connectionId);
    this.rows.set(run.id, { ...run.snapshot });
  }

  async find(id: string) {
    const row = this.rows.get(id);
    return row ? Run.restore(row) : null;
  }

  async byTokenHash(tokenHash: string) {
    const row = [...this.rows.values()].find((r) => r.tokenHash === tokenHash);
    return row ? Run.restore(row) : null;
  }

  async activeOf(connectionId: string) {
    const row = [...this.rows.values()].find(
      (r) =>
        r.connectionId === connectionId &&
        (r.status === 'queued' || r.status === 'running'),
    );
    return row ? Run.restore(row) : null;
  }

  async lastEnded(connectionId: string) {
    const row = [...this.rows.values()]
      .filter((r) => r.connectionId === connectionId && r.finishedAt)
      .at(-1);
    return row ? Run.restore(row) : null;
  }

  async save(run: Run, was: RunStatus) {
    const row = this.rows.get(run.id);
    if (row?.status !== was) return false;
    // what the writer wrote stays as it is
    const { failCode, failScope, retryAfter } = row;
    this.rows.set(run.id, {
      ...run.snapshot,
      failCode,
      failScope,
      retryAfter,
    });
    return true;
  }

  async opened() {
    return [...this.rows.values()]
      .filter((r) => r.status === 'running' && r.jobId === null)
      .map((r) => Run.restore(r));
  }

  async ofJobs() {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.status === 'queued' || (r.status === 'running' && r.jobId !== null),
      )
      .map((r) => Run.restore(r));
  }

  // what the run writer records of a failure it was told
  failed(id: string, fail: Partial<RunState>) {
    Object.assign(this.rows.get(id)!, fail);
  }
}

interface QueuedJob extends RunJob {
  jobId: string;
  delayMs: number;
}

// each connector's jobs, waiting or held by a lock token
export class FakeQueue extends RunQueue {
  readonly waiting = new Map<string, QueuedJob[]>();
  readonly held = new Map<string, { connectorId: string; token: string }>();
  readonly done_: string[] = [];

  async add(connectorId: string, job: RunJob, delayMs: number) {
    const jobs = this.waiting.get(connectorId) ?? [];
    if (!jobs.some((j) => j.jobId === job.runId) && !this.held.has(job.runId))
      jobs.push({ ...job, jobId: job.runId, delayMs });
    this.waiting.set(connectorId, jobs);
  }

  async take(
    connectorId: string,
    lockToken: string,
  ): Promise<LeasedJob | null> {
    const job = this.waiting.get(connectorId)?.shift();
    if (!job) return null;
    this.held.set(job.jobId, { connectorId, token: lockToken });
    return {
      runId: job.runId,
      connectionId: job.connectionId,
      jobId: job.jobId,
    };
  }

  async extend(_connectorId: string, jobId: string, lockToken: string) {
    return this.held.get(jobId)?.token === lockToken;
  }

  async done(_connectorId: string, jobId: string, lockToken: string) {
    if (this.held.get(jobId)?.token !== lockToken) return;
    this.held.delete(jobId);
    this.done_.push(jobId);
  }

  async gone(connectorId: string, jobId: string) {
    return (
      !this.held.has(jobId) &&
      !this.waiting.get(connectorId)?.some((j) => j.jobId === jobId)
    );
  }

  // Redis lost the job, or the queue failed it
  lose(jobId: string) {
    this.held.delete(jobId);
    for (const jobs of this.waiting.values()) {
      const at = jobs.findIndex((j) => j.jobId === jobId);
      if (at >= 0) jobs.splice(at, 1);
    }
  }

  async running(connectorId: string) {
    return [...this.held.values()].filter((h) => h.connectorId === connectorId)
      .length;
  }

  // the lock ran out: BullMQ's stalled check puts the job back
  expire(jobId: string, job: RunJob) {
    const { connectorId } = this.held.get(jobId)!;
    this.held.delete(jobId);
    this.waiting.get(connectorId)!.push({ ...job, jobId, delayMs: 0 });
  }
}

// leases as Redis keeps them: each lives `leaseMs` from its last renewal,
// on a clock the spec moves
export class FakeLeases extends OpenedLeases {
  readonly expiry = new Map<string, number>();
  now = 0;

  constructor(readonly leaseMs = 600_000) {
    super();
  }

  // the clock moved on: leases that ran out are gone
  advance(ms: number) {
    this.now += ms;
    for (const [id, at] of this.expiry)
      if (at <= this.now) this.expiry.delete(id);
  }

  async hold(runId: string) {
    this.expiry.set(runId, this.now + this.leaseMs);
  }

  async renew(runId: string) {
    if (!this.expiry.has(runId)) return false;
    this.expiry.set(runId, this.now + this.leaseMs);
    return true;
  }

  async held(runId: string) {
    return this.expiry.has(runId);
  }

  async release(runId: string) {
    this.expiry.delete(runId);
  }
}

export class FakeConnections extends ConnectionsPort {
  readonly connections = new Map<string, RunConnection>();
  readonly runnersById = new Map<string, Runner>();
  readonly pushed: { connectorId: string; grant: RunGrant }[] = [];
  readers: Record<string, string[]> = {};
  refuse?: Error;

  constructor(runners: Runner[] = [], connections: RunConnection[] = []) {
    super();
    for (const r of runners) this.runnersById.set(r.id, r);
    for (const c of connections) this.connections.set(c.id, c);
  }

  async runners() {
    return [...this.runnersById.values()];
  }

  async runner(id: string) {
    return this.runnersById.get(id) ?? null;
  }

  async connection(id: string) {
    return this.connections.get(id) ?? null;
  }

  async connectionsOf(connectorId: string): Promise<ConnectionSummary[]> {
    return [...this.connections.values()]
      .filter((c) => c.connectorId === connectorId)
      .map(({ id, kind, settings, status }) => ({
        id,
        kind,
        settings,
        status,
      }));
  }

  async push(connectorId: string, grant: RunGrant) {
    if (this.refuse) throw this.refuse;
    this.pushed.push({ connectorId, grant });
  }

  async readableBy(userId: string) {
    return this.readers[userId] ?? [];
  }
}

export class FakeMetrics extends RunMetrics {
  readonly ended_: [string, RunStatus][] = [];

  ended(connectorId: string, status: RunStatus) {
    this.ended_.push([connectorId, status]);
  }
}

export class FakeSchedules extends RunSchedules {
  readonly set_ = new Map<string, { every: number; offset: number }>();

  async set(id: string, schedule: { every: number; offset: number }) {
    this.set_.set(id, schedule);
  }

  async remove(id: string) {
    this.set_.delete(id);
  }

  async keepOnly(ids: readonly string[]) {
    for (const id of this.set_.keys())
      if (!ids.includes(id)) this.set_.delete(id);
  }
}

// the run writer's calls, by name, with the ctx each wrote as; finish
// answers as the writer does
export function fakeWriter() {
  const calls: { name: string; ctx: RunCtx; args: unknown[] }[] = [];
  const record =
    (name: string, answer: (...args: any[]) => unknown = () => undefined) =>
    async (ctx: RunCtx, ...args: unknown[]) => {
      calls.push({ name, ctx, args });
      return answer(...args);
    };
  return {
    calls,
    upsert: record('upsert'),
    remove: record('remove'),
    complete: record('complete'),
    have: record('have', (ids: string[]) =>
      ids.map((contentId) => ({ contentId, state: 'missing' })),
    ),
    putBlob: record('putBlob', () => ({ hash: 'abc', stored: true })),
    haveSet: record('haveSet', () => 'unknown'),
    useSet: record('useSet'),
    fail: record('fail'),
    finish: record('finish', (input: { partial?: boolean }) => ({
      partial: input.partial ?? false,
    })),
  };
}
