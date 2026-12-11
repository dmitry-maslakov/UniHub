import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  ConnectionTopItemsQuery,
  CourseRootsQuery,
  GrantSourcesQuery,
  SetsInUseQuery,
  VisibleHashesQuery,
  type ConnectionTopItem,
  type GrantSource,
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

// CourseLink names a top item by its space and key, not by a foreign key:
// it's there before any connector has reported the item, and stays when
// the item goes
@QueryHandler(CourseRootsQuery)
export class CourseRootsHandler implements IQueryHandler<CourseRootsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ courseIds }: CourseRootsQuery) {
    if (!courseIds.length) return [];
    const rows = await this.txHost.tx.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM "Item" i
      JOIN "CourseLink" cl ON cl.space = i.space AND cl.key = i.key
      WHERE cl."courseId" = ANY(${[...courseIds]}::text[])
      ORDER BY i.id`;
    return rows.map(({ id }) => id);
  }
}

// the same match of a link to the roots as linkVisible's grant branch
@QueryHandler(GrantSourcesQuery)
export class GrantSourcesHandler implements IQueryHandler<GrantSourcesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ rootIds }: GrantSourcesQuery) {
    if (!rootIds.length) return [];
    const roots = [...rootIds];
    return this.txHost.tx.$queryRaw<GrantSource[]>`
      SELECT DISTINCT c.id AS "connectionId", NULL::text AS "setId"
      FROM "Link" l JOIN "Connection" c ON c.id = l."connectionId"
      WHERE (l."rootId" = ANY(${roots}::text[])
        OR l."itemId" = ANY(${roots}::text[]))
        AND c."ownerType" = 'group'
      UNION
      SELECT DISTINCT c.id, cs."setId"
      FROM "Link" l
      JOIN "ConnectionSet" cs ON cs."setId" = l."setId"
      JOIN "Connection" c ON c.id = cs."connectionId"
      WHERE (l."rootId" = ANY(${roots}::text[])
        OR l."itemId" = ANY(${roots}::text[]))
        AND c."ownerType" = 'group'
      ORDER BY 1, 2`;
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

@QueryHandler(ConnectionTopItemsQuery)
export class ConnectionTopItemsHandler implements IQueryHandler<ConnectionTopItemsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ connectionIds }: ConnectionTopItemsQuery) {
    if (!connectionIds.length) return [];
    return this.txHost.tx.$queryRaw<ConnectionTopItem[]>`
      SELECT DISTINCT c.id AS "connectionId", i.space, i.key
      FROM unnest(${[...connectionIds]}::text[]) c(id)
      JOIN "Link" l ON l."rootId" = l."itemId"
        AND (l."connectionId" = c.id
          OR l."setId" IN (SELECT cs."setId" FROM "ConnectionSet" cs
                           WHERE cs."connectionId" = c.id))
      JOIN "Item" i ON i.id = l."itemId"
      ORDER BY 1, 2, 3`;
  }
}
