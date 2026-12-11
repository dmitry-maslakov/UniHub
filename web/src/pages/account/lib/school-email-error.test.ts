import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api';
import { schoolEmailError } from './school-email-error';

describe('schoolEmailError', () => {
  it("reads the hub's code", () => {
    expect(schoolEmailError(new ApiError(409, { code: 'EMAIL_TAKEN' }))).toBe(
      'EMAIL_TAKEN',
    );
    expect(schoolEmailError(new ApiError(400, { code: 'CODE_WRONG' }))).toBe(
      'CODE_WRONG',
    );
  });

  it('tells too many tries a minute apart', () => {
    expect(schoolEmailError(new ApiError(429, undefined))).toBe('TOO_MANY');
  });

  it('is a failure for anything else', () => {
    expect(schoolEmailError(new ApiError(500, { code: 'X' }))).toBe('FAILED');
    expect(schoolEmailError(new Error('offline'))).toBe('FAILED');
  });
});
