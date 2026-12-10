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

// A space is one connection's own when it is `p:` and that connection's id
// (connections' spaceOf), the space it was made with; any other is shared
@Injectable()
export class PrismaOwnTopItems extends OwnTopItems {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async find(itemId: string): Promise<OwnedTopItem | null> {
    const [row] = await this.txHost.tx.$queryRaw<Row[]>`
      SELECT i.space, i.key, c."ownerType", c."ownerId"
      FROM "Item" i
      LEFT JOIN "Connection" c
        ON i.space LIKE 'p:%' AND c.id = substr(i.space, 3)
          AND c.space = i.space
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
