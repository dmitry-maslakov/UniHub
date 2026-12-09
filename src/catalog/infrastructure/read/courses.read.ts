import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  FindCourseQuery,
  ListCoursesQuery,
  type CourseDto,
  type TopItemDto,
} from '../../application/queries.js';
import { topSlug } from '../../domain/values.js';
import { linkVisibleSql } from './access.js';
import { connectorSql, tierSql } from './links.sql.js';

const byName = new Intl.Collator('und', { numeric: true });

// by year, those that span years last, then by title
const byYear = (a: TopItemDto, b: TopItemDto) =>
  (a.year ?? Infinity) - (b.year ?? Infinity) ||
  byName.compare(a.title, b.title) ||
  (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0);

interface TopRow extends Omit<TopItemDto, 'year'> {
  year: number | null;
  courseId: string | null;
  courseSlug: string | null;
  courseName: string | null;
}

// The top items a reader reads together into courses (queries.ts): those
// linked to a course under it, any other a course of its own
export function coursesOf(rows: readonly TopRow[]): CourseDto[] {
  const courses = new Map<string, CourseDto>();
  for (const { courseId, courseSlug, courseName, ...top } of rows) {
    const slug = courseSlug ?? topSlug(top.space, top.key);
    const course = courses.get(slug) ?? {
      id: courseId,
      slug,
      name: courseName ?? top.title,
      tops: [],
    };
    course.tops.push(courseId ? top : { ...top, year: null });
    courses.set(slug, course);
  }
  return [...courses.values()]
    .map((course) => ({ ...course, tops: course.tops.sort(byYear) }))
    .sort(
      (a, b) =>
        byName.compare(a.name, b.name) ||
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    );
}

@QueryHandler(ListCoursesQuery)
export class ListCoursesHandler implements IQueryHandler<ListCoursesQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  // each top item's own link the reader reads, the first of their tiers
  async execute({ reader }: ListCoursesQuery): Promise<CourseDto[]> {
    const rows = await this.txHost.tx.$queryRaw<TopRow[]>`
      SELECT t.*, cl.year, co.id AS "courseId", co.slug AS "courseSlug",
        co.name AS "courseName"
      FROM (
        SELECT DISTINCT ON (l."itemId") l."itemId", i.space, i.key, l.title,
          l.url, ${connectorSql} AS "connectorId", ${tierSql(reader)} AS tier
        FROM "Link" l JOIN "Item" i ON i.id = l."itemId"
        WHERE l."rootId" = l."itemId" AND ${linkVisibleSql(reader.scope, 'l')}
        ORDER BY l."itemId", tier, l.id
      ) t
      LEFT JOIN "CourseLink" cl ON cl.space = t.space AND cl.key = t.key
      LEFT JOIN "Course" co ON co.id = cl."courseId"`;
    return coursesOf(rows);
  }
}

@QueryHandler(FindCourseQuery)
export class FindCourseHandler implements IQueryHandler<FindCourseQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  execute({ by }: FindCourseQuery) {
    return this.txHost.tx.course.findUnique({
      where: by,
      select: { id: true, slug: true, name: true },
    });
  }
}
