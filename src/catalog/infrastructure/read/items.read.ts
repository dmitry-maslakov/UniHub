import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  GetCourseItemQuery,
  GetTextQuery,
  ListCourseItemsQuery,
  ListVisibleItemsQuery,
  type CourseItemDto,
  type Reader,
  type VisibleItemDto,
} from '../../application/queries.js';
import { readSql, type Under } from './links.sql.js';

// The items under top items a reader reads that have no content: no link
// of theirs names bytes (queries.ts)
const itemsSql = (reader: Reader, under: Under, page: Prisma.Sql) => Prisma.sql`
  WITH ${readSql(reader, under)}
  SELECT m."itemId" AS id, m."rootId", m."parentId", m.type, m.title, m.url,
    m."publishedAt", m."sourceUpdatedAt", m.meta, m.attrs, m."textHash"
  FROM m WHERE NOT EXISTS (SELECT 1 FROM ct WHERE ct."itemId" = m."itemId")
  ORDER BY m."publishedAt" DESC NULLS LAST, m."itemId"
  ${page}`;

@QueryHandler(ListCourseItemsQuery)
export class ListCourseItemsHandler implements IQueryHandler<ListCourseItemsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, rootIds, offset, limit }: ListCourseItemsQuery) {
    if (!rootIds.length) return [];
    return this.txHost.tx.$queryRaw<CourseItemDto[]>(
      itemsSql(
        reader,
        { roots: rootIds },
        Prisma.sql`OFFSET ${offset} LIMIT ${limit}`,
      ),
    );
  }
}

@QueryHandler(GetCourseItemQuery)
export class GetCourseItemHandler implements IQueryHandler<GetCourseItemQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, itemId }: GetCourseItemQuery) {
    const [item] = await this.txHost.tx.$queryRaw<CourseItemDto[]>(
      itemsSql(reader, { itemId }, Prisma.empty),
    );
    return item ?? null;
  }
}

@QueryHandler(ListVisibleItemsQuery)
export class ListVisibleItemsHandler implements IQueryHandler<ListVisibleItemsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, rootIds }: ListVisibleItemsQuery) {
    if (rootIds && !rootIds.length) return [];
    return this.txHost.tx.$queryRaw<VisibleItemDto[]>`
      WITH ${readSql(reader, { roots: rootIds })}
      SELECT m."itemId", m."rootId", m.type, m.title, m.url, m."publishedAt",
        m."textHash"
      FROM m
      WHERE m."textHash" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM ct WHERE ct."itemId" = m."itemId")`;
  }
}

@QueryHandler(GetTextQuery)
export class GetTextHandler implements IQueryHandler<GetTextQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ hash }: GetTextQuery) {
    const text = await this.txHost.tx.text.findUnique({
      where: { hash },
      select: { body: true },
    });
    return text?.body ?? null;
  }
}
