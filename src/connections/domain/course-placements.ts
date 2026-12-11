import type { CourseKey } from './course-settings.js';

// Where a user shows a top item (a course of theirs) for themselves (README,
// Course placement): in an admin's course, by its id, or in the course that
// holds another top item (an anchor), wherever that goes. Never access.
export type PlacementTarget = { courseId: string } | { anchor: CourseKey };

export interface CoursePlacement extends CourseKey {
  into: PlacementTarget;
  // the academic year it's shown for there, null for none
  year: number | null;
}

// The placements each user made, by the (space, key) of the top item
// placed. Which top items and targets the user reads, and whether a
// placement holds, is access's to say: one whose target is gone is only a
// row nobody follows.
export abstract class CoursePlacementRepository {
  // sorted by space, then key
  abstract ofUser(userId: string): Promise<CoursePlacement[]>;
  // one placed already takes the new target and year
  abstract set(userId: string, placement: CoursePlacement): Promise<void>;
  // false if it was placed nowhere
  abstract remove(userId: string, top: CourseKey): Promise<boolean>;
  // a deleted user's
  abstract removeAllOf(userId: string): Promise<void>;
}
