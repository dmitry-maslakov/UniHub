import { resolve } from 'node:path';
import { uploadsSettings } from './uploads.config.js';

describe('uploads settings', () => {
  it('keep unfinished uploads under data/uploads a day, 20 a user at once, by default', () => {
    expect(uploadsSettings.parse({})).toEqual({
      location: resolve('./data/uploads'),
      expireMs: 24 * 3_600_000,
      maxUnfinished: 20,
    });
  });

  it('refuse what would keep nothing, or keep it for good', () => {
    for (const bad of [
      { UPLOADS_EXPIRE_HOURS: '0' },
      { UPLOADS_MAX_UNFINISHED: '0' },
      { UPLOADS_EXPIRE_HOURS: '100000' },
    ])
      expect(uploadsSettings.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
  });
});
