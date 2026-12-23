import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../platform/redis/redis.module.js';
import { VisibleHashCache } from '../application/visible-hashes.js';

// ten minutes: new bytes in a scope that stays the same are found by a
// search from then on at the latest
const KEPT_MS = 600_000;

// A user's list is a key of its own per fingerprint, as JSON, set with an
// expiry (SET PX): one whose scope changed is never read again and runs out
@Injectable()
export class RedisVisibleHashCache extends VisibleHashCache {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  async get(userId: string, key: string) {
    const kept = await this.redis.get(`access:hashes:${userId}:${key}`);
    return kept === null ? null : (JSON.parse(kept) as string[]);
  }

  async put(userId: string, key: string, hashes: readonly string[]) {
    await this.redis.set(
      `access:hashes:${userId}:${key}`,
      JSON.stringify(hashes),
      'PX',
      KEPT_MS,
    );
  }
}
