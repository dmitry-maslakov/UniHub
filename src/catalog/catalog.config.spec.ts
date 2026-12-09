import { catalogSettings } from './catalog.config.js';

describe('catalog settings', () => {
  it('give a personal connection its quotas, by default or as set', () => {
    expect(catalogSettings.parse({})).toEqual({
      personalMaxItems: 20_000,
      personalMaxBytes: 2 * 1024 ** 3,
      gcEnabled: false,
      insuranceDays: 30,
      gcGraceHours: 24,
    });
    expect(
      catalogSettings.parse({
        PERSONAL_MAX_ITEMS: '10',
        PERSONAL_MAX_BYTES: '1000',
      }),
    ).toMatchObject({ personalMaxItems: 10, personalMaxBytes: 1000 });
    expect(
      catalogSettings.parse({
        GC_ENABLED: 'true',
        INSURANCE_DAYS: '7',
        GC_GRACE_HOURS: '2',
      }),
    ).toMatchObject({ gcEnabled: true, insuranceDays: 7, gcGraceHours: 2 });
    for (const bad of [
      { GC_ENABLED: 'yes' },
      { INSURANCE_DAYS: '0' },
      { PERSONAL_MAX_ITEMS: '0' },
      { PERSONAL_MAX_BYTES: 'x' },
    ])
      expect(catalogSettings.safeParse(bad).success).toBe(false);
  });
});
