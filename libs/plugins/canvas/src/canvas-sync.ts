import { SourceDownError, type RunContext } from '@app/plugin-sdk';
import type { CanvasApi } from './canvas-api.js';
import type { Course } from './canvas.types.js';
import { CourseWalk } from './course-walk.js';
import { NotVisibleError } from './errors.js';
import { courseItem, Keys } from './records.js';
import type { Site } from './site.js';

// One run: every open course the token's user is in, sent as things of the
// connection, then each course walked in a scope of its own (course-walk.ts).
// The list of courses says Complete for the whole connection, so a course
// the user left is closed; a course Canvas fails on keeps what it had (its
// scope is not completed), and the others go on.
export class CanvasSync {
  private readonly keys: Keys;

  constructor(
    private readonly api: CanvasApi,
    private readonly run: RunContext,
    private readonly site: Site,
  ) {
    this.keys = new Keys(site);
  }

  async sync() {
    const courses = await this.run.scope('', () => this.courses());
    for (const course of courses ?? [])
      await this.run.scope(this.keys.course(course.id), () =>
        new CourseWalk(
          this.api,
          this.run,
          this.keys,
          this.site,
          course.id,
        ).read(),
      );
  }

  private async courses() {
    let listed: Course[];
    try {
      listed = await this.api.list<Course>(
        '/api/v1/courses?enrollment_state=active&include[]=term',
      );
    } catch (error) {
      // the whole list refused is no sign the connection is gone: a source
      // that doesn't answer, as far as the hub is told
      if (error instanceof NotVisibleError)
        throw new SourceDownError(error.message, { cause: error });
      throw error;
    }
    // not open to its students yet: only its id comes
    const open = listed.filter((c) => !c.access_restricted_by_date);
    await this.run.upsert(
      ...open.map((course) => courseItem(this.keys, this.site, course)),
    );
    return open;
  }
}
