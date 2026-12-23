import { UnavailableError } from '@app/kernel';
import type { FailKind, HubReason } from '@app/connector-kit';

// What a source said of a scope of it (connectors-v3.md, sections 6 and 7):
// thrown by a connector's own code, and by the sdk's clients, inside
// `run.scope()`, which tells the hub with Fail. `kind` is the contract's word.
export abstract class SourceError extends Error {
  abstract readonly kind: FailKind;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

// the source does not take the connection's token: the connection reads
// nothing till it is configured again
export class SourceAuthError extends SourceError {
  readonly kind = 'auth';
}

// there is no such thing at the source (any more)
export class SourceNotFoundError extends SourceError {
  readonly kind = 'not_found';
}

// the thing is there, and closed to this connection
export class SourceForbiddenError extends SourceError {
  readonly kind = 'forbidden';
}

// The source asks to come back later: `retryAfter` in seconds, when it said.
// Access stays as it was.
export class RateLimitedError extends SourceError {
  readonly kind = 'rate_limited';

  constructor(
    readonly retryAfter?: number,
    options?: ErrorOptions,
  ) {
    super(
      retryAfter === undefined
        ? 'the source limits requests'
        : `the source limits requests, retry after ${retryAfter} s`,
      options,
    );
  }
}

// the source is away or answers with errors; access stays as it was
export class SourceDownError extends SourceError {
  readonly kind = 'down';
}

// The hub refused a call of a run: `reason` is one of the contract's
// (UNKNOWN_PARENT, INVALID_ITEM, CONTENT_TOO_LARGE, QUOTA, STATE_TOO_LARGE,
// RUN_LOST), the same over every transport. RUN_LOST ends the run: its lease
// is gone, and every call after it is refused the same way.
export class HubRefusedError extends Error {
  constructor(
    readonly reason: HubReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${reason}: ${message}`, options);
    this.name = new.target.name;
  }
}

// A heavy processor's model can't be reached (not up yet, or gone). Throw it
// then: the hub pauses the models queue and tries the job again later,
// without spending an attempt.
export class ModelUnavailableError extends UnavailableError {
  readonly reason = 'MODEL_UNAVAILABLE';
}
