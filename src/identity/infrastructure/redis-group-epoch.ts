import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../platform/redis/redis.module.js';
import { GroupEpoch } from '../domain/groups.js';

const KEY = 'identity:group-epoch';

// One counter for every group (INCR): a change of a membership is rare, and
// the cache it cuts is each user's own, built again at their next request.
@Injectable()
export class RedisGroupEpoch extends GroupEpoch {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  async current() {
    return Number((await this.redis.get(KEY)) ?? 0);
  }

  bump() {
    return this.redis.incr(KEY);
  }
}
