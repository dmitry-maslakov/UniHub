import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  SetsInUseQuery,
  VisibleHashesQuery,
} from '../../application/access.queries.js';
import { linkVisibleSql } from './access.js';

// What access builds a reader's scope of (AccessScope), and the bytes it
// reads, for the search to look through.

@QueryHandler(SetsInUseQuery)
export class SetsInUseHandler implements IQueryHandler<SetsInUseQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ connectionIds }: SetsInUseQuery) {
    if (!connectionIds.length) return [];
    return this.txHost.tx.connectionSet.findMany({
      where: { connectionId: { in: [...connectionIds] } },
      select: { connectionId: true, setId: true },
      orderBy: [{ connectionId: 'asc' }, { setId: 'asc' }],
    });
  }
}

@QueryHandler(VisibleHashesQuery)
export class VisibleHashesHandler implements IQueryHandler<VisibleHashesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ scope, options: { texts, rootIds } }: VisibleHashesQuery) {
    const under = rootIds
      ? Prisma.sql`AND (l."rootId" = ANY(${[...rootIds]}::text[])
          OR l."itemId" = ANY(${[...rootIds]}::text[]))`
      : Prisma.empty;
    const rows = await this.txHost.tx.$queryRaw<{ hash: string }[]>`
      SELECT DISTINCT cr.hash FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      WHERE cr.hash IS NOT NULL AND ${linkVisibleSql(scope, 'l')} ${under}
      ${
        texts
          ? Prisma.sql`UNION SELECT l."textHash" FROM "Link" l
              WHERE l."textHash" IS NOT NULL
                AND ${linkVisibleSql(scope, 'l')} ${under}`
          : Prisma.empty
      }
      ORDER BY 1`;
    return rows.map(({ hash }) => hash);
  }
}
