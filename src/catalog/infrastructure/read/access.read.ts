import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import type { ContentHash } from '@app/kernel';
import type { LinkScope, SetInUse } from '../../application/access.queries.js';
import type { FindingDto } from '../../application/content.queries.js';
import { topSlug } from '../../domain/values.js';
import { linkVisibleSql } from './access.js';

// What access builds a reader's scope of (AccessScope), and the bytes it
// reads, for the search to look through.

interface FindingRow extends Omit<FindingDto, 'course'> {
  rootSpace: string | null;
  rootKey: string | null;
  rootTitle: string | null;
}

const underSql = (rootIds?: readonly string[]) =>
  rootIds
    ? Prisma.sql`AND (l."rootId" = ANY(${[...rootIds]}::text[])
        OR l."itemId" = ANY(${[...rootIds]}::text[]))`
    : Prisma.empty;

@Injectable()
export class AccessReads {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  // the sets these connections use (ConnectionSet), each with its connection
  async setsInUse(connectionIds: readonly string[]): Promise<SetInUse[]> {
    if (!connectionIds.length) return [];
    return this.txHost.tx.connectionSet.findMany({
      where: { connectionId: { in: [...connectionIds] } },
      select: { connectionId: true, setId: true },
      orderBy: [{ connectionId: 'asc' }, { setId: 'asc' }],
    });
  }

  // the sha256 of the bytes the links a scope reads name, each once: what a
  // search may look through. `texts` adds those of their items' texts;
  // `rootIds` keeps the links under these top items (or the items
  // themselves)
  async visibleHashes(
    scope: LinkScope,
    { texts, rootIds }: { texts?: boolean; rootIds?: readonly string[] } = {},
  ) {
    const under = underSql(rootIds);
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

  // The links of `scope` holding these hashes (bytes or text), the
  // reader's own connections' first, then groups', then sets', each order
  // kept by link id. `rootIds` keeps those under these top items. A link's
  // root is named as the reader names it: the top item itself, by its
  // link's title in the same connection or set
  async findings(
    scope: LinkScope,
    hashes: readonly ContentHash[],
    { rootIds }: { rootIds?: readonly string[] } = {},
  ): Promise<FindingDto[]> {
    if (!hashes.length) return [];
    // the links holding the bytes and those naming the text, each by its
    // own index, then only those checked: an OR of the two (the joined
    // ContentRef's hash or the link's text) is checked link by link
    const found = [...hashes];
    const under = underSql(rootIds);
    const rows = await this.txHost.tx.$queryRaw<FindingRow[]>`
      SELECT l.id AS "linkId", l."itemId", l.type, l.title, l.url,
        l."publishedAt", cr.hash AS "contentHash", l."textHash", l."rootId",
        r.space AS "rootSpace", r.key AS "rootKey",
        rl.title AS "rootTitle"
      FROM (
        SELECT h.id FROM "Link" h
        JOIN "ContentRef" hr ON hr.id = h."contentRefId"
        WHERE hr.hash = ANY(${found}::text[])
        UNION
        SELECT h.id FROM "Link" h WHERE h."textHash" = ANY(${found}::text[])
      ) f
      JOIN "Link" l ON l.id = f.id
      LEFT JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      LEFT JOIN "Connection" conn ON conn.id = l."connectionId"
      LEFT JOIN "Item" r ON r.id = l."rootId"
      LEFT JOIN LATERAL (
        SELECT x.title FROM "Link" x
        WHERE x."itemId" = l."rootId"
          AND x."connectionId" IS NOT DISTINCT FROM l."connectionId"
          AND x."setId" IS NOT DISTINCT FROM l."setId"
        LIMIT 1
      ) rl ON true
      WHERE ${linkVisibleSql(scope, 'l')} ${under}
      ORDER BY CASE conn."ownerType" WHEN 'user' THEN 0 WHEN 'group' THEN 1
        ELSE 2 END, l.id`;
    return rows.map(({ rootSpace, rootKey, rootTitle, ...link }) => ({
      ...link,
      course:
        rootSpace !== null && rootKey !== null
          ? { slug: topSlug(rootSpace, rootKey), name: rootTitle ?? rootKey }
          : null,
    }));
  }
}
