import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api';
import { schoolEmailError, schoolEmailMessage } from './school-email-error';

describe('schoolEmailError', () => {
  it("reads the hub's code", () => {
    expect(schoolEmailError(new ApiError(409, { code: 'EMAIL_TAKEN' }))).toBe(
      'EMAIL_TAKEN',
    );
    expect(
      schoolEmailError(new ApiError(409, { code: 'TOO_MANY_CODES' })),
    ).toBe('TOO_MANY_CODES');
  });

  it('tells too many tries a minute apart', () => {
    expect(schoolEmailError(new ApiError(429, undefined))).toBe('TOO_MANY');
  });

  it('is a failure for anything else', () => {
    expect(schoolEmailError(new ApiError(500, { code: 'X' }))).toBe('FAILED');
    expect(schoolEmailError(new Error('offline'))).toBe('FAILED');
  });
});

describe('schoolEmailMessage', () => {
  it('counts the tries left of a wrong code, and says when it was the last', () => {
    expect(
      schoolEmailMessage(
        new ApiError(400, { code: 'CODE_WRONG', attemptsLeft: 3 }),
      ),
    ).toEqual({ key: 'CODE_WRONG_LEFT', count: 3 });
    expect(
      schoolEmailMessage(
        new ApiError(400, { code: 'CODE_WRONG', attemptsLeft: 0 }),
      ),
    ).toEqual({ key: 'CODE_WRONG_LAST' });
  });

  it('is the reason for anything else', () => {
    expect(
      schoolEmailMessage(new ApiError(400, { code: 'CODE_EXPIRED' })),
    ).toEqual({ key: 'CODE_EXPIRED' });
  });
});
