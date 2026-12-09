import { Injectable } from '@nestjs/common';
import {
  HiddenCourseRepository,
  type CourseKey,
} from '../domain/hidden-courses.js';

// The courses a user hides and shows again, each user's own. Which courses
// are the user's to hide is the caller's to say (access): hiding changes
// no access, so one the user doesn't read is only a row nobody looks at.
@Injectable()
export class HiddenCourses {
  constructor(private readonly hidden: HiddenCourseRepository) {}

  of(userId: string) {
    return this.hidden.ofUser(userId);
  }

  async hide(userId: string, courses: readonly CourseKey[]) {
    if (courses.length) await this.hidden.hide(userId, courses);
  }

  async unhide(userId: string, courses: readonly CourseKey[]) {
    if (courses.length) await this.hidden.unhide(userId, courses);
  }

  // a deleted user's
  removeAllOf(userId: string) {
    return this.hidden.removeAllOf(userId);
  }
}
