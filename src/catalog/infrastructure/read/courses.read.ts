import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  ListCoursesQuery,
  type CourseDto,
  type TopItemDto,
} from '../../application/queries.js';
import { topSlug } from '../../domain/values.js';
import { linkVisibleSql } from './access.js';
import { connectorSql, tierSql } from './links.sql.js';

const byName = new Intl.Collator('und', { numeric: true });

@QueryHandler(ListCoursesQuery)
export class ListCoursesHandler implements IQueryHandler<ListCoursesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  // each top item's own link the reader reads, the first of their tiers:
  // a course of its own, by name
  async execute({ reader }: ListCoursesQuery): Promise<CourseDto[]> {
    const tops = await this.txHost.tx.$queryRaw<TopItemDto[]>`
      SELECT DISTINCT ON (l."itemId") l."itemId", i.space, i.key, l.title,
        l.url, ${connectorSql} AS "connectorId", ${tierSql(reader)} AS tier
      FROM "Link" l JOIN "Item" i ON i.id = l."itemId"
      WHERE l."rootId" = l."itemId" AND ${linkVisibleSql(reader.scope, 'l')}
      ORDER BY l."itemId", tier, l.id`;
    return tops
      .map((top) => ({
        slug: topSlug(top.space, top.key),
        name: top.title,
        tops: [top],
      }))
      .sort(
        (a, b) =>
          byName.compare(a.name, b.name) ||
          (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
      );
  }
}
