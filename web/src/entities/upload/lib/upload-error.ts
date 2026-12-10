import { ApiError, errorCode } from '@/shared/api';

// What a refused upload or write says, by the hub's reason (`code`) or its
// status: a key of the uploads namespace's `error`
export type UploadErrorKey =
  | 'error.tooLarge'
  | 'error.quota'
  | 'error.tooManyUnfinished'
  | 'error.busy'
  | 'error.rateLimited'
  | 'error.noFolder'
  | 'error.changed'
  | 'error.invalidName'
  | 'error.tooDeep'
  | 'error.intoItself'
  | 'error.notAFolder'
  | 'error.notReadable'
  | 'error.unreadable'
  | 'error.offline'
  | 'error.other';

const BY_CODE: Record<string, UploadErrorKey> = {
  QUOTA: 'error.quota',
  TOO_MANY_UNFINISHED: 'error.tooManyUnfinished',
  RUN_ACTIVE: 'error.busy',
  NO_SUCH_UPLOAD: 'error.noFolder',
  CONTENT_HASH_MISMATCH: 'error.changed',
  INVALID_UPLOAD: 'error.invalidName',
  TOO_DEEP: 'error.tooDeep',
  MOVE_INTO_ITSELF: 'error.intoItself',
  NOT_A_FOLDER: 'error.notAFolder',
  NOT_READABLE: 'error.notReadable',
};

// by what the hub answered: no status for a request that never got one
export function uploadErrorKey(
  status: number | undefined,
  code: string | undefined,
): UploadErrorKey {
  if (code && BY_CODE[code]) return BY_CODE[code];
  if (status === undefined || status === 0) return 'error.offline';
  if (status === 413) return 'error.tooLarge';
  if (status === 429) return 'error.rateLimited';
  if (status === 404) return 'error.noFolder';
  return 'error.other';
}

// a REST write's failure: an ApiError, or a fetch that failed outright
export const writeErrorKey = (error: unknown) =>
  error instanceof ApiError
    ? uploadErrorKey(error.status, errorCode(error))
    : uploadErrorKey(undefined, undefined);
