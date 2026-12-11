import type { TFunction } from 'i18next';
import { ApiError, errorCode } from '@/shared/api';

// What a refused step says, and what to do next. The connector's own words
// (422) are plain text, given as the message: the caller shows them as text,
// never as markup.
export function configureErrorText(
  t: TFunction<'connections'>,
  error: unknown,
): string {
  if (!(error instanceof ApiError)) return t('error.other');
  switch (error.status) {
    case 400:
      return t('error.bad');
    case 404:
      return t('error.gone');
    case 409:
      return errorCode(error) === 'ACCOUNT_CONNECTED'
        ? t('error.accountConnected')
        : t('error.onePerOwner');
    case 422: {
      const message = (error.error as { message?: unknown } | undefined)
        ?.message;
      return typeof message === 'string' && message
        ? message
        : t('error.refused');
    }
    case 429:
      return t('error.tooMany');
    case 503:
      return t('error.unavailable');
    default:
      return t('error.other');
  }
}
