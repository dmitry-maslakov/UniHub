import type { Json } from '@app/kernel';
import { ConflictError } from '@app/kernel';
import type { JsonObject } from '@bufbuild/protobuf';
import type { RunCtx } from '../../catalog/contracts.js';

// What the transports need of the run queue (connectors-v3.md, §8), as a
// port: the queue itself is runs' own (BullMQ, a Postgres row of history)
// and answers these. Whoever reaches the hub, a built-in connector or one
// over gRPC or HTTP, is told the same here.

// A connection as a run gets it
export interface GrantedConnection {
  id: string;
  kind: string;
  settings: JsonObject;
  secrets: JsonObject;
  // what the connection's last finished run saved, null at first
  state: Json | null;
}

// The right to one run: its token writes to this run's connection only
export interface GrantedRun {
  runId: string;
  token: string;
  connection: GrantedConnection;
  deadline: Date;
}

export interface ConnectionSummary {
  id: string;
  kind: string;
  settings: JsonObject;
}

// The run's lease is gone (it ran out, or another run has the connection's
// state since): every call after it is refused the same way (RUN_LOST)
export class RunLostError extends ConflictError {
  readonly reason = 'RUN_LOST';

  constructor() {
    super("the run's lease is gone");
  }
}

export abstract class RunAccess {
  // A long poll: the run the hub assigned to a connector's connections,
  // null once `waitSeconds` pass (or `signal` aborts) with none
  abstract next(
    connectorId: string,
    waitSeconds: number,
    signal: AbortSignal,
  ): Promise<GrantedRun | null>;
  // the connector's connections, for one that decides whom to visit
  abstract connections(connectorId: string): Promise<ConnectionSummary[]>;
  // A run the connector decides on, in the queue as the hub's are.
  // NoSuchConnectionError for a connection that isn't the connector's
  abstract open(connectorId: string, connectionId: string): Promise<GrantedRun>;
  // Who a run token writes as, its lease renewed by the call (as renew()
  // does). null for a token that is none's or whose run is over;
  // RunLostError for one whose lease is gone
  abstract resolve(token: string): Promise<RunCtx | null>;
  // The one rule of a run's lease for every transport: renews it, or
  // RunLostError when it is gone. A built-in connector's run, which has no
  // token, is held to it before each write; resolve() applies it to a token's
  abstract renew(run: RunCtx): Promise<void>;
  // RunLostError when the connection's state isn't the one (by its hash,
  // stableHash) the run began with
  abstract expectState(ctx: RunCtx, expected: string): Promise<void>;
}
