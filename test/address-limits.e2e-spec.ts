import { Redis } from 'ioredis';
import { RedisAddressLimits } from '../src/identity/infrastructure/redis-address-limits.js';

// A school email's counts by address, on the real Redis: one code past the
// minute however many ask at once (SET NX), a window that starts with its
// first hit and isn't moved by the next, and wrong tries kept per user. What
// the counts decide is the domain's (emails.spec, email.handlers.spec).

describe('RedisAddressLimits', () => {
  let redis: Redis;
  let limits: RedisAddressLimits;
  const window = { cooldownMs: 60_000, windowMs: 86_400_000 };

  beforeAll(() => {
    redis = new Redis(process.env.REDIS_URL!);
    limits = new RedisAddressLimits(redis);
  });

  afterAll(() => redis.quit());

  it('lets one of several at once past the minute, and counts it alone', async () => {
    const tries = await Promise.all(
      [1, 2, 3].map(() => limits.sending('once@limits.test', window)),
    );

    expect(tries.filter((t) => !t.recent)).toEqual([
      { recent: false, sent: 1 },
    ]);
    expect(tries.filter((t) => t.recent)).toHaveLength(2);
  });

  it('starts the window with the first hit, which the next leaves where it is', async () => {
    const userId = 'u1';
    expect(await limits.failed('win@limits.test', userId, 5_000)).toBe(1);
    const key = (await redis.keys('identity:school-email:failed:u1*'))[0];
    const first = await redis.pttl(key);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(5_000);

    expect(await limits.failed('win@limits.test', userId, 60_000)).toBe(2);
    expect(await redis.pttl(key)).toBeLessThanOrEqual(first);
  });

  it("keeps each user's wrong tries of an address apart", async () => {
    await limits.failed('apart@limits.test', 'ana', 60_000);
    await limits.failed('apart@limits.test', 'ana', 60_000);

    expect(await limits.failures('apart@limits.test', 'ana')).toBe(2);
    expect(await limits.failures('apart@limits.test', 'bo')).toBe(0);
  });
});
