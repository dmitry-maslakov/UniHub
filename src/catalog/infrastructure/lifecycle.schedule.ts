import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Lifecycle } from '../application/lifecycle.js';

// every hour, where the background work runs (the scheduler's options);
// several instances at once do it twice, which changes nothing the second
// time
@Injectable()
export class LifecycleSchedule {
  private readonly logger = new Logger(LifecycleSchedule.name);

  constructor(private readonly lifecycle: Lifecycle) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'lifecycle' })
  async sweep() {
    try {
      const swept = await this.lifecycle.run();
      if (swept && Object.values(swept).some(Boolean))
        this.logger.log(`swept ${JSON.stringify(swept)}`);
    } catch (err) {
      this.logger.error('lifecycle failed', (err as Error).stack);
    }
  }
}
