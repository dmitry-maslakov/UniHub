import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Redis, Result } from 'ioredis';
import { SitePace } from '@app/plugin-sdk';
import { REDIS } from '../../../platform/redis/redis.module.js';

declare module 'ioredis' {
  interface RedisCommander<Context> {
    sitePaceTake(key: string, gapMs: number): Result<number, Context>;
    sitePaceEnded(key: string, gapMs: number): Result<number, Context>;
  }
}

const key = (host: string) => `plugins:site-pace:${host}`;

// Redis's own clock, the same for every process; the key holds when the
// host's next turn may start (ms), and goes once that has passed
const NOW = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local gap = tonumber(ARGV[1])
local next = tonumber(redis.call('GET', KEYS[1]) or '0')
`;

// the sdk's turnOf(): a turn starts now or at the next, which moves a gap
// past it; answers the wait
const TAKE = `${NOW}
local at = math.max(now, next)
redis.call('SET', KEYS[1], at + gap, 'PX', at + gap - now + 1)
return at - now
`;

// the sdk's endOf(): the next turn a gap past the end, never sooner
const ENDED = `${NOW}
if now + gap > next then
  redis.call('SET', KEYS[1], now + gap, 'PX', gap + 1)
end
return 0
`;

// The turns at a site, shared by every run of every process through Redis:
// each take and end is one script, so two runs never take the same turn
@Injectable()
export class RedisSitePace extends SitePace implements OnModuleInit {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  onModuleInit() {
    this.redis.defineCommand('sitePaceTake', { numberOfKeys: 1, lua: TAKE });
    this.redis.defineCommand('sitePaceEnded', { numberOfKeys: 1, lua: ENDED });
  }

  take(host: string, gapMs: number) {
    return this.redis.sitePaceTake(key(host), gapMs);
  }

  async ended(host: string, gapMs: number) {
    await this.redis.sitePaceEnded(key(host), gapMs);
  }
}
