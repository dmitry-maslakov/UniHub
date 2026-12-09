import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  CourseRootsQuery,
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

@QueryHandler(VisibleHashesQuery)
export class VisibleHashesHandler implements IQueryHandler<VisibleHashesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ scope }: VisibleHashesQuery) {
    const rows = await this.txHost.tx.$queryRaw<{ hash: string }[]>`
      SELECT DISTINCT cr.hash FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      WHERE cr.hash IS NOT NULL AND ${linkVisibleSql(scope, 'l')}
      ORDER BY cr.hash`;
    return rows.map(({ hash }) => hash);
  }
}
