import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { ContentHash, MediaType } from '@app/kernel';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import type {
  CourseContentDto,
  CourseDto,
  CourseFileDto,
  CourseItemDto,
  Reader,
  SharedContentDto,
  TopItemDto,
} from '../../application/queries.js';
import { topSlug } from '../../domain/values.js';
import { linkVisibleSql } from './access.js';
import {
  connectorSql,
  pathsSql,
  readSql,
  tierSql,
  type Under,
} from './links.sql.js';

const byName = new Intl.Collator('und', { numeric: true });

// The items under top items a reader reads that have no content: no link
// of theirs names bytes (queries.ts)
const itemsSql = (reader: Reader, under: Under, page: Prisma.Sql) => Prisma.sql`
  WITH ${readSql(reader, under)}
  SELECT m."itemId" AS id, m."rootId", m."parentId", m.type, m.title, m.url,
    m."publishedAt", m."sourceUpdatedAt", m.meta, m.attrs, m."textHash",
    m.mime
  FROM m WHERE NOT EXISTS (SELECT 1 FROM ct WHERE ct."itemId" = m."itemId")
  ORDER BY m."publishedAt" DESC NULLS LAST, m."itemId"
  ${page}`;

// The items under top items a reader reads that have content: a link of
// theirs names bytes (queries.ts). Their metadata is their first link's,
// their bytes the first link's that names some the hub has.

interface FileRow extends Omit<CourseFileDto, 'size' | 'mime' | 'contentHash'> {
  size: bigint | null;
  mime: string | null;
  contentHash: string | null;
}

// the columns were checked on the way in (RunWriter); size is a bigint in
// the database, for files over 2 GB
const fileOf = ({
  size,
  mime,
  contentHash,
  ...row
}: FileRow): CourseFileDto => ({
  ...row,
  size: size === null ? null : Number(size),
  mime: mime as MediaType | null,
  contentHash: contentHash as ContentHash | null,
});

const filesSql = (
  reader: Reader,
  under: Under,
  where: Prisma.Sql,
  page: Prisma.Sql,
) => Prisma.sql`
  WITH RECURSIVE ${readSql(reader, under)}, ${pathsSql}
  SELECT m."itemId" AS id, m."rootId", m."parentId", m.type, m.title AS name,
    p.path, m.url, m.size, m.mime, m."sourceUpdatedAt",
    ct.hash AS "contentHash"
  FROM m JOIN ct ON ct."itemId" = m."itemId"
  JOIN paths p ON p.of = m."itemId"
  WHERE ${where}
  ORDER BY p.path, m.title, m."itemId"
  ${page}`;

// What a reader reads of courses (queries.ts), straight from the database
@Injectable()
export class CourseReads {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  // each top item's own link the reader reads, the first of their tiers:
  // a course of its own, by name
  async courses(reader: Reader): Promise<CourseDto[]> {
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

  // the items of these top items the reader reads, newest first, without
  // those that have content (files)
  async items(
    reader: Reader,
    rootIds: readonly string[],
    offset: number,
    limit: number,
  ) {
    if (!rootIds.length) return [];
    return this.txHost.tx.$queryRaw<CourseItemDto[]>(
      itemsSql(
        reader,
        { roots: rootIds },
        Prisma.sql`OFFSET ${offset} LIMIT ${limit}`,
      ),
    );
  }

  // one of them by its id, null when the reader reads it through no link
  // under a top item, or it has content
  async item(reader: Reader, itemId: string) {
    const [item] = await this.txHost.tx.$queryRaw<CourseItemDto[]>(
      itemsSql(reader, { itemId }, Prisma.empty),
    );
    return item ?? null;
  }

  // a text items name by its sha256, null for one the hub doesn't keep
  async text(hash: string) {
    const text = await this.txHost.tx.text.findUnique({
      where: { hash },
      select: { body: true },
    });
    return text?.body ?? null;
  }

  // their files by path and name; with `parentId`, those right under it
  async files(
    reader: Reader,
    rootIds: readonly string[],
    offset: number,
    limit: number,
    parentId?: string,
  ) {
    if (!rootIds.length) return [];
    const rows = await this.txHost.tx.$queryRaw<FileRow[]>(
      filesSql(
        reader,
        { roots: rootIds },
        parentId === undefined
          ? Prisma.sql`TRUE`
          : Prisma.sql`m."parentId" = ${parentId}`,
        Prisma.sql`OFFSET ${offset} LIMIT ${limit}`,
      ),
    );
    return rows.map(fileOf);
  }

  // one file by its id, null when the reader reads it through no link under
  // a top item, or it has no content
  async file(reader: Reader, itemId: string) {
    const [row] = await this.txHost.tx.$queryRaw<FileRow[]>(
      filesSql(reader, { itemId }, Prisma.sql`TRUE`, Prisma.empty),
    );
    return row ? fileOf(row) : null;
  }

  // the files the reader reads whose bytes the hub has, of these top items
  // or of all, in no order
  async contents(reader: Reader, rootIds: readonly string[] | null) {
    if (rootIds && !rootIds.length) return [];
    return this.txHost.tx.$queryRaw<CourseContentDto[]>`
      WITH ${readSql(reader, { roots: rootIds })}
      SELECT m."rootId", ct.hash, m.title AS name, m.mime
      FROM m JOIN ct ON ct."itemId" = m."itemId"
      WHERE ct.hash IS NOT NULL`;
  }

  // What a course shares with others by content, as the reader reads both
  // (access's suggestedInto): only the links their scope reads count on
  // either side, so it tells nothing of what anyone else reads. Each
  // content once per candidate: the hashes under `rootIds` first, then the
  // candidates' links naming one of them
  async shared(
    reader: Reader,
    rootIds: readonly string[],
    candidateRootIds: readonly string[],
  ) {
    if (!rootIds.length || !candidateRootIds.length) return [];
    return this.txHost.tx.$queryRaw<SharedContentDto[]>`
      WITH mine AS (
        SELECT DISTINCT cr.hash FROM "Link" l
        JOIN "ContentRef" cr ON cr.id = l."contentRefId"
        WHERE cr.hash IS NOT NULL
          AND l."rootId" = ANY(${[...rootIds]}::text[])
          AND ${linkVisibleSql(reader.scope, 'l')}
      )
      SELECT DISTINCT l."rootId" AS "candidateRootId", cr.hash
      FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      JOIN mine ON mine.hash = cr.hash
      WHERE l."rootId" = ANY(${[...candidateRootIds]}::text[])
        AND ${linkVisibleSql(reader.scope, 'l')}
      ORDER BY 1, 2`;
  }
}
