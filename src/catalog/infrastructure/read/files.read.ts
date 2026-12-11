import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { ContentHash, MediaType } from '@app/kernel';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  GetCourseFileQuery,
  ListCourseContentsQuery,
  ListCourseFilesQuery,
  SharedContentQuery,
  type CourseContentDto,
  type SharedContentDto,
  type CourseFileDto,
  type Reader,
} from '../../application/queries.js';
import { linkVisibleSql } from './access.js';
import { pathsSql, readSql, type Under } from './links.sql.js';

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

@QueryHandler(ListCourseFilesQuery)
export class ListCourseFilesHandler implements IQueryHandler<ListCourseFilesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({
    reader,
    rootIds,
    offset,
    limit,
    parentId,
  }: ListCourseFilesQuery) {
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
}

@QueryHandler(GetCourseFileQuery)
export class GetCourseFileHandler implements IQueryHandler<GetCourseFileQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, itemId }: GetCourseFileQuery) {
    const [row] = await this.txHost.tx.$queryRaw<FileRow[]>(
      filesSql(reader, { itemId }, Prisma.sql`TRUE`, Prisma.empty),
    );
    return row ? fileOf(row) : null;
  }
}

@QueryHandler(ListCourseContentsQuery)
export class ListCourseContentsHandler implements IQueryHandler<ListCourseContentsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, rootIds }: ListCourseContentsQuery) {
    if (rootIds && !rootIds.length) return [];
    return this.txHost.tx.$queryRaw<CourseContentDto[]>`
      WITH ${readSql(reader, { roots: rootIds })}
      SELECT m."rootId", ct.hash, m.title AS name, m.mime
      FROM m JOIN ct ON ct."itemId" = m."itemId"
      WHERE ct.hash IS NOT NULL`;
  }
}

// each content once per candidate: the hashes under `rootIds` first, then
// the candidates' links naming one of them
@QueryHandler(SharedContentQuery)
export class SharedContentHandler implements IQueryHandler<SharedContentQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ reader, rootIds, candidateRootIds }: SharedContentQuery) {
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
