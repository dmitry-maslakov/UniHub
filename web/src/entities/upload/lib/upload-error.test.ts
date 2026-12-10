import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api';
import { uploadErrorKey, writeErrorKey } from './upload-error';

describe('uploadErrorKey', () => {
  it("says the hub's reason first, then its status", () => {
    expect(uploadErrorKey(400, 'QUOTA')).toBe('error.quota');
    expect(uploadErrorKey(409, 'TOO_MANY_UNFINISHED')).toBe(
      'error.tooManyUnfinished',
    );
    expect(uploadErrorKey(409, 'RUN_ACTIVE')).toBe('error.busy');
    expect(uploadErrorKey(422, 'MOVE_INTO_ITSELF')).toBe('error.intoItself');
    expect(uploadErrorKey(413, undefined)).toBe('error.tooLarge');
    expect(uploadErrorKey(429, undefined)).toBe('error.rateLimited');
    expect(uploadErrorKey(0, undefined)).toBe('error.offline');
    expect(uploadErrorKey(undefined, undefined)).toBe('error.offline');
    expect(uploadErrorKey(500, 'SOMETHING_NEW')).toBe('error.other');
  });

  it('reads a REST write that failed', () => {
    expect(
      writeErrorKey(new ApiError(422, { code: 'TOO_DEEP', message: 'deep' })),
    ).toBe('error.tooDeep');
    expect(writeErrorKey(new TypeError('Failed to fetch'))).toBe(
      'error.offline',
    );
  });
});
