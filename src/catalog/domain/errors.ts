import { ConflictError, NotFoundError } from '@app/kernel';

// no course has this slug, or this id
export class UnknownCourseError extends NotFoundError {
  readonly reason = 'UNKNOWN_COURSE';

  constructor(readonly course: string) {
    super(`unknown course ${course}`);
  }
}

export class CourseSlugTakenError extends ConflictError {
  readonly reason = 'COURSE_SLUG_TAKEN';

  constructor(readonly slug: string) {
    super(`course ${slug} already exists`);
  }
}
