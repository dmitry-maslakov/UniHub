import { Injectable } from '@nestjs/common';
import type { CourseKey } from '../domain/course-settings.js';
import {
  CoursePlacementRepository,
  type CoursePlacement,
} from '../domain/course-placements.js';

// The courses a user shows in others for themselves, each user's own.
// Which are theirs to place, and where, is the caller's to say (access): a
// placement changes no access, so one of a top item the user doesn't read
// is only a row nobody follows.
@Injectable()
export class CoursePlacements {
  constructor(private readonly placements: CoursePlacementRepository) {}

  of(userId: string) {
    return this.placements.ofUser(userId);
  }

  set(userId: string, placement: CoursePlacement) {
    return this.placements.set(userId, placement);
  }

  remove(userId: string, top: CourseKey) {
    return this.placements.remove(userId, top);
  }

  // a deleted user's
  removeAllOf(userId: string) {
    return this.placements.removeAllOf(userId);
  }
}
