import { Prisma } from '../../../generated/prisma/client.js';
import type { Reader } from '../../application/queries.js';
import { linkVisibleSql } from './access.js';

// What the reader queries share: the links a reader reads under top items,
// each with its place in the reader's preference, and the one link of each
// item their metadata, and their bytes, come from (queries.ts).

// The tier of the link aliased `l`: the first of `prefer` it is of, the
// number of them for none (an admin's)
export function tierSql({ prefer }: Reader): Prisma.Sql {
  if (!prefer.length) return Prisma.sql`0`;
  const cases = prefer.map(
    ({ connectionIds, setIds }, i) => Prisma.sql`WHEN
      l."connectionId" = ANY(${[...connectionIds]}::text[])
      OR l."setId" = ANY(${[...setIds]}::text[]) THEN ${i}::int`,
  );
  return Prisma.sql`CASE ${Prisma.join(cases, ' ')} ELSE ${prefer.length}::int END`;
}

// the connector of the link aliased `l`: its connection's, or that of the
// first connection using its set
export const connectorSql = Prisma.sql`COALESCE(
  (SELECT c."connectorId" FROM "Connection" c WHERE c.id = l."connectionId"),
  (SELECT c."connectorId" FROM "ConnectionSet" cs
    JOIN "Connection" c ON c.id = cs."connectionId"
    WHERE cs."setId" = l."setId" ORDER BY c."connectorId" LIMIT 1))`;

// Where the items are looked for: under these top items, under any, or
// one item alone (under any top item)
export type Under = { roots: readonly string[] | null } | { itemId: string };

const underSql = (under: Under) =>
  'itemId' in under
    ? Prisma.sql`l."itemId" = ${under.itemId} AND l."rootId" IS NOT NULL`
    : under.roots === null
      ? Prisma.sql`l."rootId" IS NOT NULL`
      : Prisma.sql`l."rootId" = ANY(${[...under.roots]}::text[])`;

// The CTEs `v`, every link the reader reads of the items below top items
// (never a top item's own) with its tier; `m`, the first of them for each
// item, its metadata; `ct`, for each item with content, the bytes of the
// first link naming some, those the hub has first. A query goes on with
// `, …` or its SELECT.
export function readSql(reader: Reader, under: Under): Prisma.Sql {
  return Prisma.sql`v AS (
      SELECT l.id, l."itemId", l."connectionId", l."setId", l."rootId",
        NULLIF(l."parentId", l."rootId") AS "parentId", l."parentId" AS pid,
        l.type, l.title, l.url, l.mime, l.size, l."publishedAt",
        l."sourceUpdatedAt", l.meta, l.attrs, l."textHash", l."contentRefId",
        ${tierSql(reader)} AS tier
      FROM "Link" l
      WHERE ${underSql(under)} AND l."itemId" <> l."rootId"
        AND ${linkVisibleSql(reader.scope, 'l')}
    ), m AS (
      SELECT DISTINCT ON ("itemId") * FROM v ORDER BY "itemId", tier, id
    ), ct AS (
      SELECT DISTINCT ON (v."itemId") v."itemId", cr.hash
      FROM v JOIN "ContentRef" cr ON cr.id = v."contentRefId"
      ORDER BY v."itemId", cr.hash IS NULL, v.tier, v.id
    )`;
}

// After readSql: `paths`, the path of each item with content, the titles of
// the items between its top item and it through its metadata's link's
// connection (or set), at most 64 deep
export const pathsSql = Prisma.sql`up(of, at, root, cid, sid, path, depth) AS (
      SELECT m."itemId", m.pid, m."rootId", m."connectionId", m."setId",
        ''::text, 0
      FROM m JOIN ct ON ct."itemId" = m."itemId"
      UNION ALL
      SELECT up.of, p."parentId", up.root, up.cid, up.sid,
        CASE WHEN up.path = '' THEN p.title ELSE p.title || '/' || up.path END,
        up.depth + 1
      FROM up JOIN "Link" p ON p."itemId" = up.at
        AND ((up.cid IS NOT NULL AND p."connectionId" = up.cid)
          OR (up.sid IS NOT NULL AND p."setId" = up.sid))
      WHERE up.at <> up.root AND up.depth < 64
    ), paths AS (
      SELECT DISTINCT ON (of) of, path FROM up ORDER BY of, depth DESC
    )`;
