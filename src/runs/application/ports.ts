import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { RunGrant } from '@app/connector-kit';
import type { ConnectsSource } from '@app/plugin-sdk';
import type { RunFailCode, RunStatus, RunTrigger } from '../domain/run.js';
import type { Runner } from '../domain/runner.js';

// What runs needs of the rest of the hub and of its queue, as ports: the
// rules stay in the use cases, the queue and the tables with their
// adapters.

// A run's job in its connector's queue: which run, of which connection
export interface RunJob {
  runId: string;
  connectionId: string;
}

// A job taken under a lease of its own (a pull or push connector's): the
// lock token it's held by, which the run's calls renew
export interface LeasedJob extends RunJob {
  jobId: string;
}

// Each connector's runs wait in a queue of their own (BullMQ): a pull
// connector takes from its own only (NextRun), the hub's executor from a
// built-in one's, and the hub hands a push connector's out (Sync). A job's
// lock is its run's lease.
export abstract class RunQueue {
  // a run's job, by the run's id, waiting `delayMs` first; one of the run
  // there already stays
  abstract add(
    connectorId: string,
    job: RunJob,
    delayMs: number,
  ): Promise<void>;
  // The next job waiting for the connector, locked by `lockToken` for the
  // lease; null when none comes within `waitMs` or `signal` aborts
  abstract take(
    connectorId: string,
    lockToken: string,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<LeasedJob | null>;
  // the lease held a while longer; false once it ran out (or the job is
  // done with)
  abstract extend(
    connectorId: string,
    jobId: string,
    lockToken: string,
  ): Promise<boolean>;
  // done with: it leaves the queue's work
  abstract done(
    connectorId: string,
    jobId: string,
    lockToken: string,
  ): Promise<void>;
  // Whether the job is out of its queue's work: none there (Redis lost
  // it), or one that ended (the queue failed it), cleared so the run's job
  // can be added again
  abstract gone(connectorId: string, jobId: string): Promise<boolean>;
  // runs the connector's queue has going now
  abstract running(connectorId: string): Promise<number>;
}

// The hub's schedule of each connection whose connector it starts
export abstract class RunSchedules {
  abstract set(
    connectionId: string,
    schedule: { every: number; offset: number },
  ): Promise<void>;
  abstract remove(connectionId: string): Promise<void>;
  // the schedules of these connections, the others' gone
  abstract keepOnly(connectionIds: readonly string[]): Promise<void>;
}

// The lease of a run a connector opened (OpenRun): it's in no queue, so the
// hub keeps its lease apart, renewed by the run's calls
export abstract class OpenedLeases {
  abstract hold(runId: string): Promise<void>;
  // whether it's held, renewing it when it is: the run's own calls
  abstract renew(runId: string): Promise<boolean>;
  // whether it's held, as it stands: the reaper's look, which keeps no run
  // alive
  abstract held(runId: string): Promise<boolean>;
  abstract release(runId: string): Promise<void>;
}

// a connection as a run gets it, its secrets open
export interface RunConnection {
  id: string;
  connectorId: string;
  kind: string;
  space: string;
  trusted: boolean;
  status: 'active' | 'rejected' | 'disabled';
  settings: JsonObject;
  secrets: JsonObject;
  state: JsonValue | null;
}

export interface ConnectionSummary {
  id: string;
  kind: string;
  settings: JsonObject;
  status: 'active' | 'rejected' | 'disabled';
}

// What connections answers
export abstract class ConnectionsPort {
  abstract runners(): Promise<Runner[]>;
  abstract runner(connectorId: string): Promise<Runner | null>;
  // null once it's gone
  abstract connection(connectionId: string): Promise<RunConnection | null>;
  abstract connectionsOf(connectorId: string): Promise<ConnectionSummary[]>;
  // Sync at a push connector, through its transport
  abstract push(connectorId: string, grant: RunGrant): Promise<void>;
  // the ids of the connections the user reads through: their own, their
  // groups'
  abstract readableBy(userId: string): Promise<string[]>;
}

// The built-in connectors, found in the hub's process, by name
export abstract class BuiltinRunners {
  abstract names(): string[];
  abstract find(name: string): ConnectsSource | null;
}

// runs as monitoring counts them, by connector: never by connection, whose
// owner may be a person
export abstract class RunMetrics {
  abstract ended(connectorId: string, status: RunStatus): void;
}

// a run as its history shows it, its progress as the hub counted it
export interface RunView {
  id: string;
  connectionId: string;
  trigger: RunTrigger;
  status: RunStatus;
  attempt: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  upserts: number;
  blobs: number;
  bytes: number;
  expected: number | null;
  failCode: RunFailCode | null;
  failScope: string | null;
  failMessage: string | null;
  retryAfter: Date | null;
}

// Runs as they're read: newest first
export abstract class RunHistory {
  abstract ofConnection(
    connectionId: string,
    limit: number,
  ): Promise<RunView[]>;
  abstract recent(filter: {
    connectionId?: string;
    status?: RunStatus;
    limit: number;
  }): Promise<RunView[]>;
}
