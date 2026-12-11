import { describe, expect, it } from 'vitest';
import { i18n } from '@/shared/i18n';
import { ApiError } from '@/shared/api';
import { configureErrorText } from './configure-error';

const t = i18n.getFixedT('en', 'connections');

describe('configureErrorText', () => {
  it("gives the connector's words as they are when it refused the answers", () => {
    const error = new ApiError(422, {
      code: 'CONFIGURE_REFUSED',
      message: 'That token is <b>not</b> valid',
    });
    expect(configureErrorText(t, error)).toBe('That token is <b>not</b> valid');
  });

  it('tells a connected account from a kind that has its one', () => {
    expect(
      configureErrorText(t, new ApiError(409, { code: 'ACCOUNT_CONNECTED' })),
    ).toBe(t('error.accountConnected'));
    expect(
      configureErrorText(t, new ApiError(409, { code: 'ONE_PER_OWNER' })),
    ).toBe(t('error.onePerOwner'));
  });

  it('says to try later when the connector could not be asked, and when there were too many tries', () => {
    expect(configureErrorText(t, new ApiError(503, {}))).toBe(
      t('error.unavailable'),
    );
    expect(configureErrorText(t, new ApiError(429, undefined))).toBe(
      t('error.tooMany'),
    );
  });

  it('falls back to a plain line for anything else', () => {
    expect(configureErrorText(t, new Error('x'))).toBe(t('error.other'));
    expect(configureErrorText(t, new ApiError(500, {}))).toBe(t('error.other'));
  });
});
