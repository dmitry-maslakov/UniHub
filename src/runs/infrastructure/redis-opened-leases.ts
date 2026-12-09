import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { REDIS } from '../../platform/redis/redis.module.js';
import { OpenedLeases } from '../application/ports.js';
import { runsConfig } from '../runs.config.js';

const key = (runId: string) => `runs:opened:${runId}`;

// The lease of a run a connector opened: a key in Redis that lives
// RUN_LEASE_SECONDS from the run's last call
@Injectable()
export class RedisOpenedLeases extends OpenedLeases {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {
    super();
  }

  async hold(runId: string) {
    await this.redis.set(key(runId), '1', 'PX', this.config.leaseMs);
  }

  async renew(runId: string) {
    return (await this.redis.pexpire(key(runId), this.config.leaseMs)) === 1;
  }

  async held(runId: string) {
    return (await this.redis.exists(key(runId))) === 1;
  }

  async release(runId: string) {
    await this.redis.del(key(runId));
  }
}
