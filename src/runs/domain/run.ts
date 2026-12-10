import { randomUUID } from 'node:crypto';

// One run of one connection (connectors-v3.md, §2, §8): its history and
// status. The queue that hands runs out is BullMQ's; a run here says what
// it was asked by, how far it got and how it ended.

// user: a write of the connection's own user (an upload), a run of its own
export type RunTrigger =
  'schedule' | 'manual' | 'connector' | 'configure' | 'user';

// queued: waiting for a connector to take it; running: one took it; then
// how it ended
export type RunStatus =
  'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled';

// a source's fact the run reported (Fail), by the contract's words
export type RunFailCode =
  'auth' | 'not_found' | 'forbidden' | 'rate_limited' | 'down';

export interface RunState {
  id: string;
  connectionId: string;
  trigger: RunTrigger;
  status: RunStatus;
  // its job in the connector's queue, none for one the connector opened
  jobId: string | null;
  // the sha256 of the token it was last given, while it runs
  tokenHash: string | null;
  // how many times it was taken
  attempt: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  // the last failure it reported (the run writer keeps these); failScope
  // null is the whole connection
  failCode: RunFailCode | null;
  failScope: string | null;
  failMessage: string | null;
  // when the source said to come back (rate_limited, down)
  retryAfter: Date | null;
}

const ACTIVE: readonly RunStatus[] = ['queued', 'running'];

// The run's life: queued, taken (running), then succeeded, partial or
// failed by its Finish, failed by the hub when it can't go on, or
// cancelled. A run whose lease ran out waits again, and is failed once it
// was taken more often than it may be.
export class Run {
  private constructor(private state: RunState) {}

  static restore(state: RunState) {
    return new Run({ ...state });
  }

  // a run the hub asks for: it waits for a connector, as a job of its own id
  static queue(connectionId: string, trigger: RunTrigger, now: Date) {
    const run = blank(connectionId, now);
    return new Run({ ...run, jobId: run.id, trigger, status: 'queued' });
  }

  // a run the connector decided on (OpenRun): running from the start
  static open(connectionId: string, tokenHash: string, now: Date) {
    return new Run({
      ...blank(connectionId, now),
      trigger: 'connector',
      status: 'running',
      tokenHash,
      attempt: 1,
      startedAt: now,
    });
  }

  // a write its user makes to the connection, in the hub's process (an
  // upload, a folder renamed): running from the start, as one the
  // connector opened, with no token: no call comes from outside
  static forUser(connectionId: string, now: Date) {
    return new Run({
      ...blank(connectionId, now),
      trigger: 'user',
      status: 'running',
      attempt: 1,
      startedAt: now,
    });
  }

  get id() {
    return this.state.id;
  }

  get snapshot(): Readonly<RunState> {
    return this.state;
  }

  get active() {
    return ACTIVE.includes(this.state.status);
  }

  // Taken by a connector (or the hub's executor), with the token its calls
  // carry, null for one run in process. False, and failed, once it has
  // been taken `maxAttempts` times already: each lease that ran out was a
  // try. A run that ended can't be taken
  take(tokenHash: string | null, now: Date, maxAttempts: number) {
    if (!this.active) return false;
    if (this.state.attempt >= maxAttempts) {
      this.fail(
        `taken ${this.state.attempt} times, its lease ran out each time`,
        now,
      );
      return false;
    }
    this.state = {
      ...this.state,
      status: 'running',
      tokenHash,
      attempt: this.state.attempt + 1,
      startedAt: now,
    };
    return true;
  }

  // its lease ran out: it waits to be taken again, its token good no longer
  lost() {
    if (this.state.status !== 'running') return;
    this.state = { ...this.state, status: 'queued', tokenHash: null };
  }

  // Its Finish: partial when it said so, failed when it failed the whole
  // connection (a refused token, the source down), succeeded otherwise
  finish(partial: boolean, now: Date) {
    const { failCode, failScope } = this.state;
    const status: RunStatus =
      failCode && failScope === null
        ? 'failed'
        : partial
          ? 'partial'
          : 'succeeded';
    this.end(status, now);
  }

  // the hub can't go on with it: the connector couldn't be reached, the
  // connection is gone, the run broke before its Finish
  fail(message: string, now: Date) {
    if (!this.active) return;
    this.state = { ...this.state, failMessage: message };
    this.end('failed', now);
  }

  cancel(now: Date) {
    if (this.active) this.end('cancelled', now);
  }

  private end(status: RunStatus, now: Date) {
    this.state = { ...this.state, status, tokenHash: null, finishedAt: now };
  }
}

const blank = (connectionId: string, now: Date) => ({
  id: randomUUID(),
  connectionId,
  jobId: null,
  tokenHash: null,
  attempt: 0,
  createdAt: now,
  startedAt: null,
  finishedAt: null,
  failCode: null,
  failScope: null,
  failMessage: null,
  retryAfter: null,
});

// When the next run of a connection may start: not before what the source
// told its last run to come back at (rate_limited, down)
export function notBefore(last: RunState | null, now: Date): Date | null {
  const at = last?.retryAfter;
  return at && at > now ? at : null;
}

// Runs as they're kept. A run's progress (upserts, blobs, bytes) and the
// failure it reported are the run writer's to write; saving a run writes
// how it stands, and only over the status it was read with: false when
// another process moved it on meanwhile
export abstract class RunRepository {
  // RunActiveError when the connection has one waiting or going already
  abstract add(run: Run): Promise<void>;
  abstract find(id: string): Promise<Run | null>;
  abstract byTokenHash(tokenHash: string): Promise<Run | null>;
  // the connection's one waiting or going, null for none
  abstract activeOf(connectionId: string): Promise<Run | null>;
  // the connection's last run that ended, null for none
  abstract lastEnded(connectionId: string): Promise<Run | null>;
  abstract save(run: Run, was: RunStatus): Promise<boolean>;
  // runs going with no job, the ones connectors opened
  abstract opened(): Promise<Run[]>;
  // runs of a queue's job, waiting or going: to queue the ones whose job
  // is gone again
  abstract ofJobs(): Promise<Run[]>;
}

// A connection's state as a run is given it and its Finish is checked
// against: none (null) before its first run saved one, which the table
// keeps as {}
export const runState = <T>(state: T | null) =>
  state === null ||
  (typeof state === 'object' &&
    !Array.isArray(state) &&
    Object.keys(state).length === 0)
    ? null
    : state;
