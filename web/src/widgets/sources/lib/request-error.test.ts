import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api';
import { i18n } from '@/shared/i18n';
import { requestErrorText } from './request-error';

const t = i18n.getFixedT('en', 'sources');

describe('requestErrorText', () => {
  it('says what to do for each refusal', () => {
    expect(
      requestErrorText(t, new ApiError(422, { code: 'ADDRESS_REFUSED' })),
    ).toMatch(/public repository/);
    expect(
      requestErrorText(t, new ApiError(409, { code: 'TOO_MANY_REQUESTS' })),
    ).toMatch(/Remove one/);
    expect(requestErrorText(t, new ApiError(429, null))).toMatch(
      /Wait a minute/,
    );
    expect(requestErrorText(t, new Error('offline'))).toBe(
      "Couldn't add the repository. Try again.",
    );
  });
});
