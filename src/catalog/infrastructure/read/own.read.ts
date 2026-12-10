import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  OwnItemQuery,
  OwnSubtreeQuery,
  type OwnItemDto,
} from '../../application/own.queries.js';

// A connection's own links as its tree (own.queries.ts). A tree is at most
// 64 deep here, as a path is (links.sql.ts)
const DEPTH = 64;

interface Row extends Omit<OwnItemDto, 'size' | 'ancestorIds'> {
  size: bigint | null;
  ancestorIds: string[] | null;
}

const columns = Prisma.sql`l."itemId", i.key, l."parentId", p.key AS "parentKey",
  l."rootId", l.type, l.title, l.mime, l.size, l."sourceUpdatedAt",
  cr."contentId"`;

const joins = Prisma.sql`JOIN "Item" i ON i.id = l."itemId"
  LEFT JOIN "Item" p ON p.id = l."parentId"
  LEFT JOIN "ContentRef" cr ON cr.id = l."contentRefId"`;

// size is a bigint in the database, for files over 2 GB
const dtoOf = ({ size, ancestorIds, ...row }: Row): OwnItemDto => ({
  ...row,
  size: size === null ? null : Number(size),
  ancestorIds: ancestorIds ?? [],
});

@QueryHandler(OwnItemQuery)
export class OwnItemHandler implements IQueryHandler<OwnItemQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ connectionId, by }: OwnItemQuery) {
    const which =
      'itemId' in by
        ? Prisma.sql`l."itemId" = ${by.itemId}`
        : Prisma.sql`i.key = ${by.key}`;
    const [row] = await this.txHost.tx.$queryRaw<Row[]>`
      WITH RECURSIVE l AS (
        SELECT l.* FROM "Link" l JOIN "Item" i ON i.id = l."itemId"
        WHERE l."connectionId" = ${connectionId} AND ${which}
      ), up(at, depth) AS (
        SELECT l."parentId", 1 FROM l WHERE l."parentId" IS NOT NULL
        UNION ALL
        SELECT a."parentId", up.depth + 1 FROM up
        JOIN "Link" a ON a."connectionId" = ${connectionId} AND a."itemId" = up.at
        WHERE a."parentId" IS NOT NULL AND up.depth < ${DEPTH}
      )
      SELECT ${columns},
        (SELECT array_agg(at ORDER BY depth) FROM up) AS "ancestorIds"
      FROM l ${joins}`;
    return row ? dtoOf(row) : null;
  }
}

@QueryHandler(OwnSubtreeQuery)
export class OwnSubtreeHandler implements IQueryHandler<OwnSubtreeQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ connectionId, itemId }: OwnSubtreeQuery) {
    const rows = await this.txHost.tx.$queryRaw<Row[]>`
      WITH RECURSIVE t("itemId", depth) AS (
        SELECT "itemId", 0 FROM "Link"
        WHERE "connectionId" = ${connectionId} AND "itemId" = ${itemId}
        UNION ALL
        SELECT c."itemId", t.depth + 1 FROM t
        JOIN "Link" c ON c."connectionId" = ${connectionId}
          AND c."parentId" = t."itemId"
        WHERE t.depth < ${DEPTH}
      )
      SELECT ${columns}, NULL::text[] AS "ancestorIds"
      FROM t JOIN "Link" l ON l."connectionId" = ${connectionId}
        AND l."itemId" = t."itemId"
      ${joins}
      ORDER BY t.depth, i.key`;
    return rows.map(dtoOf);
  }
}
