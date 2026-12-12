import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { Code } from '@connectrpc/connect';
import { refusal } from './errors.js';
import { transportConfig } from '../../../connections/contracts.js';

const MINUTE = 60_000;

// Calls a minute per connector key and per run (connectors-v3.md, §5, §8),
// counted in the hub's memory (there is one instance). Never per address: a
// connector behind NAT shares it with the others there. Throttler's own
// storage, as access's limits use.
@Injectable()
export class KeyThrottle {
  constructor(
    private readonly storage: ThrottlerStorageService,
    @Inject(transportConfig.KEY)
    private readonly config: ConfigType<typeof transportConfig>,
  ) {}

  // Counts a call of `who` ('key:<connector>', 'run:<id>'); ResourceExhausted
  // once it has made more than the minute allows
  async hit(who: string) {
    const record = await this.storage.increment(
      who,
      MINUTE,
      this.config.callsPerMinute,
      0,
      'connector',
    );
    if (record.totalHits > this.config.callsPerMinute)
      throw refusal(
        Code.ResourceExhausted,
        `at most ${this.config.callsPerMinute} calls a minute`,
        'RATE_LIMITED',
      );
  }
}
