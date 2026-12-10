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

// not a top item of the user's own: someone else's, a shared space's, or
// none at all, told apart to no one
export class NotOwnTopItemError extends NotFoundError {
  readonly reason = 'NOT_OWN_TOP_ITEM';

  constructor(readonly itemId: string) {
    super(`no top item of yours is ${itemId}`);
  }
}
