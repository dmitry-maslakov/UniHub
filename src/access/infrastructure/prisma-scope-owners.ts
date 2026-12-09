import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  OwnedConnections,
  type ConnectionStanding,
} from '../application/scope.js';

// A stand-in until connections answer queries for it: it reads that
// module's tables straight, which modules otherwise never do; an adapter
// over the bus goes in its place once they do.

const STANDING = {
  id: true,
  ownerType: true,
  status: true,
  expiresAt: true,
  epoch: true,
} satisfies Prisma.ConnectionSelect;

@Injectable()
export class PrismaOwnedConnections extends OwnedConnections {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  standingsOf(ids: readonly string[]): Promise<ConnectionStanding[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.txHost.tx.connection.findMany({
      where: { id: { in: [...ids] } },
      select: STANDING,
      orderBy: { id: 'asc' },
    });
  }

  ownedBy({
    userId,
    groupIds,
  }: {
    userId: string;
    groupIds: readonly string[];
  }): Promise<ConnectionStanding[]> {
    return this.txHost.tx.connection.findMany({
      where: {
        OR: [
          { ownerType: 'user', ownerId: userId },
          { ownerType: 'group', ownerId: { in: [...groupIds] } },
        ],
      },
      select: STANDING,
      orderBy: { id: 'asc' },
    });
  }

  async subscribedBy(userId: string) {
    const rows = await this.txHost.tx.subscription.findMany({
      where: { userId },
      select: { connectionId: true },
      orderBy: { connectionId: 'asc' },
    });
    return rows.map(({ connectionId }) => connectionId);
  }
}
