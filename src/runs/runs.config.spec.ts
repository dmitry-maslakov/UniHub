import { runsSettings } from './runs.config.js';

describe('runs settings', () => {
  it('run hourly, with a lease of ten minutes and three tries, by default', () => {
    expect(runsSettings.parse({})).toEqual({
      everyMs: 60 * 60_000,
      leaseMs: 600_000,
      maxAttempts: 3,
      concurrency: 4,
      timeoutMs: 60 * 60_000,
      longPollMs: 50_000,
      userWaitMs: 30_000,
    });
  });

  it('refuse what would break the queue or a proxy', () => {
    for (const bad of [
      { RUN_EVERY_MINUTES: '1' },
      { RUN_LEASE_SECONDS: '10' },
      { RUN_MAX_ATTEMPTS: '0' },
      { RUN_CONCURRENCY: '1.5' },
      { RUN_LONG_POLL_SECONDS: '120' },
    ])
      expect(runsSettings.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
  });
});
