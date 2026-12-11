import { ApiError, errorCode } from '@/shared/api';

// What a refused placement says, by the hub's reason (`code`) or its
// status: a key of the courses namespace's `place.error`
export type PlacementErrorKey =
  | 'place.error.notReadable'
  | 'place.error.adminLinked'
  | 'place.error.intoItself'
  | 'place.error.tooDeep'
  | 'place.error.rateLimited'
  | 'place.error.offline'
  | 'place.error.other';

const BY_CODE: Record<string, PlacementErrorKey> = {
  NOT_READABLE: 'place.error.notReadable',
  ADMIN_LINKED: 'place.error.adminLinked',
  INTO_ITSELF: 'place.error.intoItself',
  TOO_DEEP: 'place.error.tooDeep',
};

// an ApiError by its code, else its status; a fetch that failed outright
// is offline
export function placementErrorKey(error: unknown): PlacementErrorKey {
  if (!(error instanceof ApiError)) return 'place.error.offline';
  const code = errorCode(error);
  if (code && BY_CODE[code]) return BY_CODE[code];
  if (error.status === 404) return 'place.error.notReadable';
  if (error.status === 429) return 'place.error.rateLimited';
  return 'place.error.other';
}
