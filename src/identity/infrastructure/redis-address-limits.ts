import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../platform/redis/redis.module.js';
import { AddressLimits } from '../domain/emails.js';

const key = (address: string, what: 'cooldown' | 'sent' | 'failed') =>
  `identity:school-email:${what}:${address}`;

// A counter per address and window, made with the first hit and gone with
// its window: kept apart from the rows, so a row removed and added again
// starts no new day.
@Injectable()
export class RedisAddressLimits extends AddressLimits {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  async sending(
    address: string,
    { cooldownMs, windowMs }: { cooldownMs: number; windowMs: number },
  ) {
    // one at a time past the minute, however many ask at once (NX)
    const first = await this.redis.set(
      key(address, 'cooldown'),
      '1',
      'PX',
      cooldownMs,
      'NX',
    );
    if (!first)
      return {
        recent: true,
        sent: Number((await this.redis.get(key(address, 'sent'))) ?? 0),
      };
    return {
      recent: false,
      sent: await this.hit(key(address, 'sent'), windowMs),
    };
  }

  failed(address: string, windowMs: number) {
    return this.hit(key(address, 'failed'), windowMs);
  }

  async failures(address: string) {
    return Number((await this.redis.get(key(address, 'failed'))) ?? 0);
  }

  // the window starts with its first hit (PEXPIRE NX)
  private async hit(counter: string, windowMs: number) {
    const [[, count]] = (await this.redis
      .multi()
      .incr(counter)
      .pexpire(counter, windowMs, 'NX')
      .exec()) as [[Error | null, number], [Error | null, number]];
    return count;
  }
}
