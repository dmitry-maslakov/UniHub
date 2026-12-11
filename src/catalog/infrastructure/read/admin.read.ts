import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  ListHubCoursesQuery,
  ListLinkableTopItemsQuery,
  type HubCourseDto,
  type HubLinkDto,
  type LinkableTopItemDto,
} from '../../application/queries.js';
import { connectorSql } from './links.sql.js';

// What admins read of the courses they made and the top items they link.
// Only the links of groups' connections, or of the sets they use, name a
// top item to an admin, whatever those connections' status: what a user's
// own connection holds is theirs (queries.ts). So is a link of a top item of
// a space of a user's own personal connection (their uploads'): a user shows
// one in a course by a placement, but an admin's link names any space and
// key blindly (LinkTopItemHandler), so one may still name it
const ofGroups = Prisma.sql`(
  EXISTS (SELECT 1 FROM "Connection" c
    WHERE c.id = l."connectionId" AND c."ownerType" = 'group')
  OR EXISTS (SELECT 1 FROM "ConnectionSet" cs
    JOIN "Connection" c ON c.id = cs."connectionId"
    WHERE cs."setId" = l."setId" AND c."ownerType" = 'group'))`;

interface HubRow extends Partial<HubLinkDto> {
  id: string;
  slug: string;
  name: string;
}

@QueryHandler(ListHubCoursesQuery)
export class ListHubCoursesHandler implements IQueryHandler<ListHubCoursesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute(): Promise<HubCourseDto[]> {
    const rows = await this.txHost.tx.$queryRaw<HubRow[]>`
      SELECT co.id, co.slug, co.name, cl.space, cl.key, cl.year, t.title,
        t."connectorId"
      FROM "Course" co
      LEFT JOIN "CourseLink" cl ON cl."courseId" = co.id
        AND NOT EXISTS (SELECT 1 FROM "Connection" own
          JOIN "Connector" k ON k.id = own."connectorId"
          WHERE own.space = cl.space AND k.trust = 'personal'
            AND own."ownerType" = 'user')
      LEFT JOIN LATERAL (
        SELECT l.title, ${connectorSql} AS "connectorId"
        FROM "Item" i JOIN "Link" l ON l."itemId" = i.id
        WHERE i.space = cl.space AND i.key = cl.key
          AND l."rootId" = l."itemId" AND ${ofGroups}
        ORDER BY l.id LIMIT 1
      ) t ON TRUE
      ORDER BY co.slug, cl.year NULLS LAST, cl.space, cl.key`;
    const courses = new Map<string, HubCourseDto>();
    for (const {
      id,
      slug,
      name,
      space,
      key,
      year,
      title,
      connectorId,
    } of rows) {
      const course = courses.get(id) ?? { id, slug, name, links: [] };
      if (space !== undefined && space !== null && key)
        course.links.push({
          space,
          key,
          year: year ?? null,
          title: title ?? null,
          connectorId: connectorId ?? null,
        });
      courses.set(id, course);
    }
    return [...courses.values()];
  }
}

interface LinkableRow extends Omit<LinkableTopItemDto, 'course'> {
  courseId: string | null;
  courseSlug: string | null;
  courseName: string | null;
}

@QueryHandler(ListLinkableTopItemsQuery)
export class ListLinkableTopItemsHandler implements IQueryHandler<ListLinkableTopItemsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute(): Promise<LinkableTopItemDto[]> {
    const rows = await this.txHost.tx.$queryRaw<LinkableRow[]>`
      SELECT t.*, co.id AS "courseId", co.slug AS "courseSlug",
        co.name AS "courseName"
      FROM (
        SELECT DISTINCT ON (l."itemId") i.space, i.key, l.title,
          ${connectorSql} AS "connectorId"
        FROM "Link" l JOIN "Item" i ON i.id = l."itemId"
        WHERE l."rootId" = l."itemId" AND ${ofGroups}
        ORDER BY l."itemId", l.id
      ) t
      LEFT JOIN "CourseLink" cl ON cl.space = t.space AND cl.key = t.key
      LEFT JOIN "Course" co ON co.id = cl."courseId"`;
    return rows.map(({ courseId, courseSlug, courseName, ...top }) => ({
      ...top,
      course:
        courseId && courseSlug && courseName
          ? { id: courseId, slug: courseSlug, name: courseName }
          : null,
    }));
  }
}
