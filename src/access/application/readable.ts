import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  GetCourseFileQuery,
  GetCourseItemQuery,
  ListCoursesQuery,
  type CourseSlug,
  type Reader,
} from '../../catalog/contracts.js';
import { HiddenCoursesOfQuery } from '../../connections/contracts.js';
import { NotReadableError } from './errors.js';
import { grouped } from './grouping.js';
import { AccessScopes } from './scope.js';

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

  // The courses the user reads, as they see them (grouping.ts), those they
  // hide too, by name
  async courses(userId: string) {
    const reader = await this.reader(userId);
    const [courses, hidden] = await Promise.all([
      this.queries.execute(new ListCoursesQuery(reader)),
      this.queries.execute(new HiddenCoursesOfQuery(userId)),
    ]);
    return { reader, courses: grouped(courses, hidden) };
  }

  // one of them by its slug, with the ids of its top items
  async course(userId: string, slug: CourseSlug) {
    const { reader, courses } = await this.courses(userId);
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
