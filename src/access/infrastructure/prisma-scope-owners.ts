import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  OwnedConnections,
  UserGroups,
  type ConnectionStanding,
} from '../application/scope.js';

// Stand-ins until identity's groups (GroupsOfUserQuery) and connections'
// own queries are there: they read those modules' tables straight, which
// modules otherwise never do. Each goes once its module answers a query
// for it, an adapter over the bus in its place.

// The groups a user is a member of (by hand or by an email rule, as
// GroupMember rows). The group of everyone has no rows: the scope adds it
// (ALL_GROUP)
@Injectable()
export class PrismaUserGroups extends UserGroups {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async groupIdsOf(userId: string) {
    const rows = await this.txHost.tx.groupMember.findMany({
      where: { userId },
      select: { groupId: true },
      orderBy: { groupId: 'asc' },
    });
    return rows.map(({ groupId }) => groupId);
  }
}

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
