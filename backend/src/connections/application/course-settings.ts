import { Injectable } from '@nestjs/common';
import {
  CourseSettingRepository,
  type CourseKey,
  type CourseMode,
} from '../domain/course-settings.js';

// The modes a user sets their courses' top items to, and takes back to
// the default, each user's own. Which top items are the user's to set is
// the caller's to say (access): a mode changes no access, so one of a top
// item the user doesn't read is only a row nobody looks at.
@Injectable()
export class CourseSettings {
  constructor(private readonly settings: CourseSettingRepository) {}

  of(userId: string) {
    return this.settings.ofUser(userId);
  }

  async set(userId: string, courses: readonly CourseKey[], mode: CourseMode) {
    if (courses.length) await this.settings.set(userId, courses, mode);
  }

  async reset(userId: string, courses: readonly CourseKey[]) {
    if (courses.length) await this.settings.reset(userId, courses);
  }

  // a deleted user's
  removeAllOf(userId: string) {
    return this.settings.removeAllOf(userId);
  }
}
