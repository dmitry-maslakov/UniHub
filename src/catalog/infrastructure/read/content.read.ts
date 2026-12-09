import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { ContentHash, MediaType } from '@app/kernel';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  ContentNamesQuery,
  FindNamedCourseQuery,
  LinkedTextQuery,
  ListFindingsQuery,
  ListLinkedContentsQuery,
  ListLinkedTextsQuery,
  type ContentNameDto,
  type FindingDto,
  type LinkedContentDto,
} from '../../application/content.queries.js';
import { TOP_SLUG_PREFIX, topSlug } from '../../domain/top-slug.js';
import { linkVisibleSql } from './access.js';

// What processing and search read of links by sha256 (content.queries.ts).

@QueryHandler(ContentNamesQuery)
export class ContentNamesHandler implements IQueryHandler<ContentNamesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  execute({ hash, limit }: ContentNamesQuery) {
    return this.txHost.tx.$queryRaw<ContentNameDto[]>`
      SELECT DISTINCT l.title AS name, l.mime FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      WHERE cr.hash = ${hash}
      ORDER BY l.title, l.mime
      LIMIT ${limit}`;
  }
}

@QueryHandler(ListLinkedContentsQuery)
export class ListLinkedContentsHandler implements IQueryHandler<ListLinkedContentsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ after, limit, names }: ListLinkedContentsQuery) {
    const rows = await this.txHost.tx.$queryRaw<
      { hash: ContentHash; names: { name: string; mime: string | null }[] }[]
    >`
      SELECT cr.hash, to_jsonb((array_agg(DISTINCT jsonb_build_object(
          'name', l.title, 'mime', l.mime)))[1:${names}::int]) AS names
      FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      WHERE cr.hash IS NOT NULL
        AND (${after}::text IS NULL OR cr.hash > ${after}::text)
      GROUP BY cr.hash
      ORDER BY cr.hash
      LIMIT ${limit}`;
    return rows.map(({ hash, names }): LinkedContentDto => ({
      hash,
      names: names
        .map(({ name, mime }) => ({ name, mime: mime as MediaType | null }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }
}

@QueryHandler(LinkedTextQuery)
export class LinkedTextHandler implements IQueryHandler<LinkedTextQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ hash }: LinkedTextQuery) {
    const [row] = await this.txHost.tx.$queryRaw<{ body: string }[]>`
      SELECT t.body FROM "Text" t
      WHERE t.hash = ${hash}
        AND EXISTS (SELECT FROM "Link" l WHERE l."textHash" = t.hash)`;
    return row?.body ?? null;
  }
}

@QueryHandler(ListLinkedTextsQuery)
export class ListLinkedTextsHandler implements IQueryHandler<ListLinkedTextsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ after, limit }: ListLinkedTextsQuery) {
    const rows = await this.txHost.tx.$queryRaw<{ hash: ContentHash }[]>`
      SELECT DISTINCT l."textHash" AS hash FROM "Link" l
      WHERE l."textHash" IS NOT NULL
        AND (${after}::text IS NULL OR l."textHash" > ${after}::text)
      ORDER BY 1
      LIMIT ${limit}`;
    return rows.map(({ hash }) => hash);
  }
}

interface FindingRow extends Omit<FindingDto, 'course'> {
  rootSpace: string | null;
  rootKey: string | null;
  courseSlug: string | null;
  courseName: string | null;
  rootTitle: string | null;
}

// a link's root, as the reader names it: the admin's course that links it,
// else the top item itself, by its link's title in the same connection or
// set
@QueryHandler(ListFindingsQuery)
export class ListFindingsHandler implements IQueryHandler<ListFindingsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({
    scope,
    hashes,
    options: { rootIds, hiddenBy },
  }: ListFindingsQuery): Promise<FindingDto[]> {
    if (!hashes.length) return [];
    const under = rootIds
      ? Prisma.sql`AND (l."rootId" = ANY(${[...rootIds]}::text[])
          OR l."itemId" = ANY(${[...rootIds]}::text[]))`
      : Prisma.empty;
    const shown =
      hiddenBy === undefined
        ? Prisma.empty
        : Prisma.sql`AND NOT EXISTS (
            SELECT FROM "HiddenCourse" hc
            WHERE hc."userId" = ${hiddenBy}
              AND hc.space = r.space AND hc.key = r.key)`;
    const rows = await this.txHost.tx.$queryRaw<FindingRow[]>`
      SELECT l.id AS "linkId", l."itemId", l.type, l.title, l.url,
        l."publishedAt", cr.hash AS "contentHash", l."textHash",
        r.space AS "rootSpace", r.key AS "rootKey",
        co.slug AS "courseSlug", co.name AS "courseName",
        rl.title AS "rootTitle"
      FROM "Link" l
      LEFT JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      LEFT JOIN "Connection" conn ON conn.id = l."connectionId"
      LEFT JOIN "Item" r ON r.id = l."rootId"
      LEFT JOIN "CourseLink" cl ON cl.space = r.space AND cl.key = r.key
      LEFT JOIN "Course" co ON co.id = cl."courseId"
      LEFT JOIN LATERAL (
        SELECT x.title FROM "Link" x
        WHERE x."itemId" = l."rootId"
          AND x."connectionId" IS NOT DISTINCT FROM l."connectionId"
          AND x."setId" IS NOT DISTINCT FROM l."setId"
        LIMIT 1
      ) rl ON true
      WHERE (cr.hash = ANY(${[...hashes]}::text[])
          OR l."textHash" = ANY(${[...hashes]}::text[]))
        AND ${linkVisibleSql(scope, 'l')} ${under} ${shown}
      ORDER BY CASE conn."ownerType" WHEN 'user' THEN 0 WHEN 'group' THEN 1
        ELSE 2 END, l.id`;
    return rows.map(
      ({ rootSpace, rootKey, courseSlug, courseName, rootTitle, ...link }) => ({
        ...link,
        course: courseSlug
          ? { slug: courseSlug, name: courseName! }
          : rootSpace !== null && rootKey !== null
            ? { slug: topSlug(rootSpace, rootKey), name: rootTitle ?? rootKey }
            : null,
      }),
    );
  }
}

@QueryHandler(FindNamedCourseQuery)
export class FindNamedCourseHandler implements IQueryHandler<FindNamedCourseQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ scope, slug }: FindNamedCourseQuery) {
    const visible = linkVisibleSql(scope, 'l');
    if (slug.startsWith(TOP_SLUG_PREFIX)) {
      // a slug is a hash of the item's (space, key): the top items the
      // reader reads that no course links, each tried
      const roots = await this.txHost.tx.$queryRaw<
        { id: string; space: string; key: string }[]
      >`
        SELECT DISTINCT r.id, r.space, r.key FROM "Link" l
        JOIN "Item" r ON r.id = l."rootId"
        WHERE ${visible}
          AND NOT EXISTS (
            SELECT FROM "CourseLink" cl
            WHERE cl.space = r.space AND cl.key = r.key)`;
      const root = roots.find(({ space, key }) => topSlug(space, key) === slug);
      if (!root) return null;
      const [named] = await this.txHost.tx.$queryRaw<{ title: string }[]>`
        SELECT l.title FROM "Link" l
        WHERE l."itemId" = ${root.id} AND ${visible}
        ORDER BY l.id LIMIT 1`;
      return { slug, name: named?.title ?? root.key, rootIds: [root.id] };
    }
    const course = await this.txHost.tx.course.findUnique({
      where: { slug },
      select: { name: true },
    });
    if (!course) return null;
    const rows = await this.txHost.tx.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM "Item" i
      JOIN "CourseLink" cl ON cl.space = i.space AND cl.key = i.key
      JOIN "Course" co ON co.id = cl."courseId"
      WHERE co.slug = ${slug}
        AND EXISTS (
          SELECT FROM "Link" l
          WHERE (l."rootId" = i.id OR l."itemId" = i.id) AND ${visible})
      ORDER BY i.id`;
    if (!rows.length) return null;
    return { slug, name: course.name, rootIds: rows.map(({ id }) => id) };
  }
}
