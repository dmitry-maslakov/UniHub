import {
  ConflictError,
  InvalidError,
  NotFoundError,
  UnprocessableError,
} from '@app/kernel';

// No item of that id among the user's uploads: someone else's, another
// source's, or none at all, one answer for all three
export class NoSuchUploadError extends NotFoundError {
  readonly reason = 'NO_SUCH_UPLOAD';

  constructor(readonly itemId: string) {
    super('no such item among your uploads');
  }
}

// a file can't hold anything: a parent is a folder
export class NotAFolderError extends UnprocessableError {
  readonly reason = 'NOT_A_FOLDER';

  constructor(readonly itemId: string) {
    super('not a folder');
  }
}

// a folder moved into itself or into a folder under it
export class MoveIntoItselfError extends UnprocessableError {
  readonly reason = 'MOVE_INTO_ITSELF';

  constructor(readonly itemId: string) {
    super('a folder can not go into itself or a folder under it');
  }
}

// folders nested deeper than MAX_DEPTH
export class TooDeepError extends UnprocessableError {
  readonly reason = 'TOO_DEEP';

  constructor(readonly maxDepth: number) {
    super(`folders go at most ${maxDepth} deep`);
  }
}

// only a folder at the top is shown in a course
export class NotATopFolderError extends UnprocessableError {
  readonly reason = 'NOT_A_TOP_FOLDER';

  constructor(readonly itemId: string) {
    super('only a folder at the top of your uploads is shown in a course');
  }
}

// an upload past what the user may keep: the bytes of the quota left, or
// one file's largest size
export class OverQuotaError extends InvalidError {
  readonly reason = 'QUOTA';

  constructor(readonly maxBytes: number) {
    super(`your uploads keep at most ${maxBytes} bytes`);
  }
}

// more uploads begun and not finished than a user may have at once
export class TooManyUnfinishedError extends ConflictError {
  readonly reason = 'TOO_MANY_UNFINISHED';

  constructor(readonly max: number) {
    super(`at most ${max} uploads unfinished at once: finish or cancel one`);
  }
}

// what an upload says of its file isn't what the hub takes: `issue` says
// why (a name, the sha256)
export class InvalidUploadError extends InvalidError {
  readonly reason = 'INVALID_UPLOAD';

  constructor(readonly issue: string) {
    super(`invalid upload: ${issue}`);
  }
}
