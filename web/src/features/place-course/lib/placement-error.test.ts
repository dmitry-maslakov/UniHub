import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api';
import { placementErrorKey } from './placement-error';

const refused = (status: number, code?: string) =>
  new ApiError(status, code ? { statusCode: status, code } : null);

describe('placementErrorKey', () => {
  it("says why the hub refused, by its reason's code", () => {
    expect(placementErrorKey(refused(404, 'NOT_READABLE'))).toBe(
      'place.error.notReadable',
    );
    expect(placementErrorKey(refused(422, 'ADMIN_LINKED'))).toBe(
      'place.error.adminLinked',
    );
    expect(placementErrorKey(refused(422, 'INTO_ITSELF'))).toBe(
      'place.error.intoItself',
    );
    expect(placementErrorKey(refused(422, 'TOO_DEEP'))).toBe(
      'place.error.tooDeep',
    );
  });

  it('falls back on the status, and on offline for a fetch that failed', () => {
    expect(placementErrorKey(refused(404))).toBe('place.error.notReadable');
    expect(placementErrorKey(refused(429))).toBe('place.error.rateLimited');
    expect(placementErrorKey(refused(422, 'SOMETHING_NEW'))).toBe(
      'place.error.other',
    );
    expect(placementErrorKey(refused(500))).toBe('place.error.other');
    expect(placementErrorKey(new TypeError('Failed to fetch'))).toBe(
      'place.error.offline',
    );
  });
});
