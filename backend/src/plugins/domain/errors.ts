import { ConflictError } from '@app/kernel';

// two plugins under one name, or two unpackers of one format
export class UsedTwiceError extends ConflictError {
  readonly reason = 'USED_TWICE';

  constructor(
    readonly what: string,
    readonly value: string,
  ) {
    super(`${what} "${value}" is used twice`);
  }
}
