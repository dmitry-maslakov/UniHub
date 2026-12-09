import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { SubscriptionRepository } from '../domain/subscriptions.js';

@Injectable()
export class PrismaSubscriptionRepository extends SubscriptionRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  // twice is once
  async add(userId: string, connectionId: string) {
    await this.txHost.tx.subscription.createMany({
      data: { userId, connectionId },
      skipDuplicates: true,
    });
  }

  async remove(userId: string, connectionId: string) {
    await this.txHost.tx.subscription.deleteMany({
      where: { userId, connectionId },
    });
  }

  async ofUser(userId: string) {
    const rows = await this.txHost.tx.subscription.findMany({
      where: { userId },
      select: { connectionId: true },
    });
    return new Set(rows.map((r) => r.connectionId));
  }

  async removeAllOf(userId: string) {
    await this.txHost.tx.subscription.deleteMany({ where: { userId } });
  }
}
