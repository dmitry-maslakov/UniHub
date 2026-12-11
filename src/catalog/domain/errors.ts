import { ConflictError, NotFoundError, UnprocessableError } from '@app/kernel';

// no course has this slug, or this id
export class UnknownCourseError extends NotFoundError {
  readonly reason = 'UNKNOWN_COURSE';

  constructor(readonly course: string) {
    super(`unknown course ${course}`);
  }
}

// a space of a user's own personal connection (their uploads'): a user
// shows one of its top items in a course by a placement of their own, which
// they move and take back (README, Course placement). An admin's link would
// hold it there for good, and the admins' list doesn't show it
export class OwnSpaceError extends UnprocessableError {
  readonly reason = 'OWN_SPACE';

  constructor(readonly space: string) {
    super(`${space} is a user's own space`);
  }
}

export class CourseSlugTakenError extends ConflictError {
  readonly reason = 'COURSE_SLUG_TAKEN';

  constructor(readonly slug: string) {
    super(`course ${slug} already exists`);
  }
}
