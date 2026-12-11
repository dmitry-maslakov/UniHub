import { ApiError, errorCode } from '@/shared/api';

// the refusals of a school email the page has words for
const KNOWN = [
  'EMAIL_TAKEN',
  'EMAIL_IS_PRIMARY',
  'EMAIL_ALREADY_ADDED',
  'TOO_MANY_EMAILS',
  'TOO_MANY_CODES',
  'CODE_SENT_RECENTLY',
  'CODE_WRONG',
  'CODE_EXPIRED',
] as const;

export type SchoolEmailError = (typeof KNOWN)[number] | 'TOO_MANY' | 'FAILED';

// Which refusal it was, for the words to say: the hub's code, too many
// tries a minute, or anything else
export function schoolEmailError(error: unknown): SchoolEmailError {
  if (error instanceof ApiError && error.status === 429) return 'TOO_MANY';
  const code = errorCode(error);
  return code && (KNOWN as readonly string[]).includes(code)
    ? (code as SchoolEmailError)
    : 'FAILED';
}

// the tries left of a code, as a wrong one's refusal says
export function attemptsLeftOf(error: unknown): number | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const left = (error.error as { attemptsLeft?: unknown } | null | undefined)
    ?.attemptsLeft;
  return typeof left === 'number' ? left : undefined;
}

// the message's key and its count: a wrong code says how many tries are
// left, the last one that a new code is needed
export function schoolEmailMessage(error: unknown) {
  const reason = schoolEmailError(error);
  const left = attemptsLeftOf(error);
  if (reason === 'CODE_WRONG' && left !== undefined)
    return left > 0
      ? { key: 'CODE_WRONG_LEFT' as const, count: left }
      : { key: 'CODE_WRONG_LAST' as const };
  return { key: reason };
}
