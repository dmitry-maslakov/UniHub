import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  GetCourseFileQuery,
  GetCourseItemQuery,
  ListCoursesQuery,
  type CourseSlug,
  type Reader,
} from '../../catalog/contracts.js';
import {
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  type CoursePlacement,
} from '../../connections/contracts.js';
import { NotReadableError } from './errors.js';
import { grouped } from './grouping.js';
import { AccessScopes, type AccessScope } from './scope.js';

// What a user may read, for each use case of access. The rule is
// AccessScope's (connectors-v3.md, §3): catalog finds only the links the
// user's scope reads, and whatever they can't read is a NotReadableError,
// so a caller can't tell "not yours" from "doesn't exist". The scope is
// worked out afresh on every call: a group left or a grant taken back
// counts from the next request on.
@Injectable()
export class Readable {
  constructor(
    private readonly queries: QueryBus,
    private readonly scopes: AccessScopes,
  ) {}

  // what catalog's queries take for the user now
  async reader(userId: string): Promise<Reader> {
    return (await this.scopes.of(userId)).reader();
  }

  // The courses the user reads, as they see them (grouping.ts), in every
  // mode, by name, those they placed in others among their hosts'
  async courses(userId: string) {
    return this.coursesIn(await this.scopes.of(userId));
  }

  // the same, of a scope the caller worked out already
  async coursesIn(scope: AccessScope) {
    const { reader, courses, placements } = await this.placingIn(scope);
    return { reader, courses: courses(placements) };
  }

  // The same with the user's placements apart: the courses as they'd be
  // with others (`courses`), for a placement to be checked before it's kept
  async placing(userId: string) {
    const { courses, placements } = await this.placingIn(
      await this.scopes.of(userId),
    );
    return { placements, courses };
  }

  private async placingIn(scope: AccessScope) {
    const reader = scope.reader();
    const [read, settings, placements] = await Promise.all([
      this.queries.execute(new ListCoursesQuery(reader)),
      this.queries.execute(new CourseSettingsOfQuery(scope.userId)),
      this.queries.execute(new CoursePlacementsOfQuery(scope.userId)),
    ]);
    return {
      reader,
      placements,
      courses: (these: readonly CoursePlacement[]) =>
        grouped(read, settings, these, scope.admin),
    };
  }

  // one of them by its slug, with the ids of its top items, those placed
  // in it too
  async course(userId: string, slug: CourseSlug) {
    return this.courseIn(await this.scopes.of(userId), slug);
  }

  // `read`, the courses as coursesIn() gave them already
  async courseIn(
    scope: AccessScope,
    slug: CourseSlug,
    read: ReturnType<Readable['coursesIn']> = this.coursesIn(scope),
  ) {
    const { reader, courses } = await read;
    const course = courses.find((c) => c.slug === slug);
    if (!course) throw new NotReadableError('course');
    return { reader, course, rootIds: course.tops.map(({ itemId }) => itemId) };
  }

  async item(reader: Reader, itemId: string) {
    const item = await this.queries.execute(
      new GetCourseItemQuery(reader, itemId),
    );
    if (!item) throw new NotReadableError('item');
    return item;
  }

  async file(reader: Reader, fileId: string) {
    const file = await this.queries.execute(
      new GetCourseFileQuery(reader, fileId),
    );
    if (!file) throw new NotReadableError('file');
    return file;
  }
}
