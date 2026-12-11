import { ApiError, errorCode } from '@/shared/api';

// the refusals of a school email the page has words for
const KNOWN = [
  'EMAIL_TAKEN',
  'EMAIL_IS_PRIMARY',
  'EMAIL_ALREADY_ADDED',
  'TOO_MANY_EMAILS',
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
