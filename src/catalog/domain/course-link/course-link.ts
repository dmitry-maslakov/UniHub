import type { Course } from '../course/course.js';
import type { AcademicYear, TopItemKey } from '../values.js';

// Which course a top item (a source's course) is part of, by its space and
// key: it names the item whether any connector has reported it yet or not,
// and stays when the item goes. A top item belongs to one course at most:
// linking it again moves it. Canvas makes a new course every year, hence
// the year.
export class CourseLink {
  private constructor(
    readonly top: TopItemKey,
    readonly courseId: string,
    // null when the top item spans years
    readonly year: AcademicYear | null,
  ) {}

  static of(
    top: TopItemKey,
    course: Pick<Course, 'id'>,
    year: AcademicYear | null,
  ) {
    return new CourseLink({ space: top.space, key: top.key }, course.id, year);
  }
}
