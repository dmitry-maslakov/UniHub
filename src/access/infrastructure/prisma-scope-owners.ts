import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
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
// GroupMember rows), and the group of everyone, `all`, when there is one
@Injectable()
export class PrismaUserGroups extends UserGroups {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async groupIdsOf(userId: string) {
    const groups = await this.txHost.tx.group.findMany({
      where: { OR: [{ slug: 'all' }, { members: { some: { userId } } }] },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return groups.map(({ id }) => id);
  }
}

@Injectable()
export class PrismaOwnedConnections extends OwnedConnections {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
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
      select: {
        id: true,
        ownerType: true,
        status: true,
        expiresAt: true,
        epoch: true,
      },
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
