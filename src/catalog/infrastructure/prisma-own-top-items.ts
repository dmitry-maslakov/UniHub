import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  OwnTopItems,
  type OwnedTopItem,
  type SpaceOwner,
} from '../domain/course-link/own-top-items.js';

interface Row {
  space: string;
  key: string;
  ownerType: SpaceOwner['type'] | null;
  ownerId: string | null;
}

// A space is one connection's own when that connection's connector is
// personal (connections' spaceOf gives each of its connections a space of
// its own); a trusted connector's is shared
@Injectable()
export class PrismaOwnTopItems extends OwnTopItems {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async find(itemId: string): Promise<OwnedTopItem | null> {
    const [row] = await this.txHost.tx.$queryRaw<Row[]>`
      SELECT i.space, i.key, c."ownerType", c."ownerId"
      FROM "Item" i
      LEFT JOIN ("Connection" c
        JOIN "Connector" k ON k.id = c."connectorId" AND k.trust = 'personal')
        ON c.space = i.space
      WHERE i.id = ${itemId}
        AND EXISTS (SELECT 1 FROM "Link" l
          WHERE l."itemId" = i.id AND l."rootId" = i.id)`;
    if (!row) return null;
    const { space, key, ownerType, ownerId } = row;
    return {
      top: { space, key },
      owner:
        ownerType && ownerId !== null ? { type: ownerType, id: ownerId } : null,
    };
  }
}
