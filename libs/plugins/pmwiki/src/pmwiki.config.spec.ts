import { pmwikiSettings } from './pmwiki.config.js';

const parse = (env: Record<string, string>) => pmwikiSettings.safeParse(env);

describe('pmwikiSettings', () => {
  it('has the defaults of an environment with nothing set', () => {
    expect(parse({}).data).toEqual({
      userAgent: 'course-sync',
      delayMs: 1000,
      maxRequests: 900,
      revisitDays: 7,
    });
  });

  it('takes the numbers set, and the defaults for those set empty', () => {
    expect(
      parse({
        PMWIKI_USER_AGENT: 'campus-bot',
        PMWIKI_DELAY_MS: '0',
        PMWIKI_MAX_REQUESTS: '',
        PMWIKI_REVISIT_DAYS: '1',
      }).data,
    ).toEqual({
      userAgent: 'campus-bot',
      delayMs: 0,
      maxRequests: 900,
      revisitDays: 1,
    });
  });

  it('refuses a delay below 0 and a budget or revisit below 1', () => {
    expect(parse({ PMWIKI_DELAY_MS: '-1' }).success).toBe(false);
    expect(parse({ PMWIKI_MAX_REQUESTS: '0' }).success).toBe(false);
    expect(parse({ PMWIKI_REVISIT_DAYS: '0' }).success).toBe(false);
  });
});
