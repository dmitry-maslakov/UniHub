import { catalogSettings } from './catalog.config.js';

describe('catalog settings', () => {
  it('give a personal connection its quotas, by default or as set', () => {
    expect(catalogSettings.parse({})).toEqual({
      personalMaxItems: 20_000,
      personalMaxBytes: 2 * 1024 ** 3,
    });
    expect(
      catalogSettings.parse({
        PERSONAL_MAX_ITEMS: '10',
        PERSONAL_MAX_BYTES: '1000',
      }),
    ).toEqual({ personalMaxItems: 10, personalMaxBytes: 1000 });
    for (const bad of [
      { PERSONAL_MAX_ITEMS: '0' },
      { PERSONAL_MAX_BYTES: 'x' },
    ])
      expect(catalogSettings.safeParse(bad).success).toBe(false);
  });
});
