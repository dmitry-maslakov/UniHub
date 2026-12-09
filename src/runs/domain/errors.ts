import { ConflictError, NotFoundError } from '@app/kernel';

// The run a token names is gone, over, or someone else's now: its lease
// ran out and it was taken again, or it finished. The contract's RUN_LOST
// (hub.proto's ErrorReason): the connector lets go of it
export class RunLostError extends ConflictError {
  readonly reason = 'RUN_LOST';

  constructor(why: string) {
    super(`the run is lost: ${why}`);
  }
}

// A connection runs once at a time: one waits or goes already
export class RunActiveError extends ConflictError {
  readonly reason = 'RUN_ACTIVE';

  constructor(readonly connectionId: string) {
    super('a run of the connection waits or goes already');
  }
}

// No run of that id the one asking may see
export class NoSuchRunError extends NotFoundError {
  readonly reason = 'NO_SUCH_RUN';

  constructor(readonly runId: string) {
    super('no such run');
  }
}

// No connection of that id the connector may run, or none at all: one
// answer for both
export class NoRunnableConnectionError extends NotFoundError {
  readonly reason = 'NO_SUCH_CONNECTION';

  constructor(readonly connectionId: string) {
    super('no such connection');
  }
}

// The connection reads nothing now (its credential refused, turned off):
// it runs once it's configured again
export class ConnectionInactiveError extends ConflictError {
  readonly reason = 'CONNECTION_INACTIVE';

  constructor(readonly connectionId: string) {
    super('the connection is not active');
  }
}
