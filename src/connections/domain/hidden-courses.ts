// A top item (a course) as the hub knows it apart from any connection: by
// its connector's space and the key the connector gave it
export interface CourseKey {
  space: string;
  key: string;
}

// The courses each user hides, by their (space, key). Hiding is a
// convenience, never access: a hidden course is read as before by every
// route, search and MCP, and only left out of the user's list of courses.
// One with no row is shown.
export abstract class HiddenCourseRepository {
  // sorted by space, then key
  abstract ofUser(userId: string): Promise<CourseKey[]>;
  // twice is once
  abstract hide(userId: string, courses: readonly CourseKey[]): Promise<void>;
  // none to show is as good as shown
  abstract unhide(userId: string, courses: readonly CourseKey[]): Promise<void>;
  abstract removeAllOf(userId: string): Promise<void>;
}
