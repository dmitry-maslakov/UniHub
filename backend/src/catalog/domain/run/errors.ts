import { ConflictError, InvalidError } from '@app/kernel';

// What a run is refused for. The reasons are the contract's
// (hub.proto's ErrorReason) where it names one, and transports answer them
// by it.

// an item names a parent the connection hasn't sent, in this batch before
// it or in a run before
export class UnknownParentError extends InvalidError {
  readonly reason = 'UNKNOWN_PARENT';

  constructor(
    readonly key: string,
    readonly parent: string,
  ) {
    super(`${key}: unknown parent ${parent}`);
  }
}

// an item, or a batch of them, that isn't what the contract describes
export class InvalidItemError extends InvalidError {
  readonly reason = 'INVALID_ITEM';

  constructor(readonly issues: string[]) {
    super(`invalid item: ${issues.join('; ')}`);
  }
}

// a personal connection past its share: items or bytes (§5)
export class QuotaError extends InvalidError {
  readonly reason = 'QUOTA';

  constructor(what: 'items' | 'bytes', limit: number) {
    super(`a personal connection keeps at most ${limit} ${what}`);
  }
}

// a connection's state is small and opaque (§2)
export class StateTooLargeError extends InvalidError {
  readonly reason = 'STATE_TOO_LARGE';

  constructor(limit: number) {
    super(`a connection's state is at most ${limit} bytes`);
  }
}

// bytes another run is downloading under its lease: Have answered
// "downloading" to this one
export class ContentLeasedError extends ConflictError {
  readonly reason = 'CONTENT_LEASED';

  constructor(readonly contentId: string) {
    super(`${contentId}: another run is downloading it`);
  }
}

// bytes that aren't what the sender said they hash to
export class ContentHashMismatchError extends InvalidError {
  readonly reason = 'CONTENT_HASH_MISMATCH';

  constructor(readonly contentId: string) {
    super(`${contentId}: the bytes don't hash to the sha256 sent`);
  }
}
