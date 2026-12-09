import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  CountCourseReadersQuery,
  ListCourseReadersQuery,
  type CourseReaderDto,
} from '../../identity/contracts.js';
import {
  FindCourseQuery,
  ListHubCoursesQuery,
  ListLinkableTopItemsQuery,
  UnknownCourseError,
  type CourseRef,
  type HubLinkDto,
  type LinkableTopItemDto,
} from '../../catalog/contracts.js';
import type { Page } from './page.js';

export type HubLinkView = HubLinkDto;

export interface HubCourseView extends CourseRef {
  readers: number;
  links: HubLinkView[];
}

export type LinkableTopItemView = LinkableTopItemDto;

export interface LinkableView {
  total: number;
  topItems: LinkableTopItemView[];
}

const byName = new Intl.Collator('und', { numeric: true });

// Text as a name is matched by: lower case, without diacritics (đ as d
// too, which has none to take off)
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

// whether a name has every word of `q`, in any case, with or without
// diacritics
export function nameHas(name: string, q: string) {
  const words = folded(q).split(/\s+/).filter(Boolean);
  const text = folded(name);
  return words.every((word) => text.includes(word));
}

// What admins see of the courses they made, and of the top items to link
// to them: read from catalog and identity (who is granted what). An admin
// learns nothing of what users' own connections hold: a link names a top
// item by a group's connection alone (catalog's queries).
@Injectable()
export class HubCourses {
  constructor(private readonly queries: QueryBus) {}

  async list(): Promise<HubCourseView[]> {
    const courses = await this.queries.execute(new ListHubCoursesQuery());
    const readers = await this.queries.execute(
      new CountCourseReadersQuery(courses.map(({ id }) => id)),
    );
    return courses
      .map((course) => ({ ...course, readers: readers.get(course.id) ?? 0 }))
      .sort(
        (a, b) =>
          byName.compare(a.name, b.name) || byName.compare(a.slug, b.slug),
      );
  }

  // UnknownCourseError for an id no course has
  async readers(courseId: string): Promise<CourseReaderDto[]> {
    const course = await this.queries.execute(
      new FindCourseQuery({ id: courseId }),
    );
    if (!course) throw new UnknownCourseError(courseId);
    return this.queries.execute(new ListCourseReadersQuery(courseId));
  }

  // the top items of groups' connections whose titles have `q`, by title
  async linkable({
    q,
    offset,
    limit,
  }: Page & { q?: string }): Promise<LinkableView> {
    const all = await this.queries.execute(new ListLinkableTopItemsQuery());
    const found = all
      .filter(({ title }) => !q || nameHas(title, q))
      .sort(
        (a, b) =>
          byName.compare(a.title, b.title) ||
          byName.compare(a.connectorId ?? '', b.connectorId ?? '') ||
          byName.compare(a.space, b.space) ||
          byName.compare(a.key, b.key),
      );
    return {
      total: found.length,
      topItems: found.slice(offset, offset + limit),
    };
  }
}
