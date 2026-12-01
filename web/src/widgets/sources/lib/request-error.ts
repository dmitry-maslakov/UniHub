import type { TFunction } from 'i18next';
import { ApiError, errorCode } from '@/shared/api';

// What a refused request says, and what to do next
export function requestErrorText(t: TFunction<'sources'>, error: unknown) {
  const code = errorCode(error);
  if (code === 'ADDRESS_REFUSED') return t('requests.refused');
  if (code === 'TOO_MANY_REQUESTS') return t('requests.tooMany');
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 400) return t('requests.refused');
  if (status === 429) return t('requests.tooFast');
  return t('requests.failed');
}
