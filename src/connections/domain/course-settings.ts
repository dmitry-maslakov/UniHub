// A top item (a course) as the hub knows it apart from any connection: by
// its connector's space and the key the connector gave it
export interface CourseKey {
  space: string;
  key: string;
}

// How a user keeps a course they read (README, Course modes): on My
// courses, searched by default without being listed, or in the background,
// read and searched only when asked for. Never access: a course in any mode
// is read as before by every route, search and MCP. Highest first.
export const COURSE_MODES = ['main', 'search', 'background'] as const;
export type CourseMode = (typeof COURSE_MODES)[number];

export interface CourseSetting extends CourseKey {
  mode: CourseMode;
}

// The settings each user made, by the (space, key) of a top item they
// read. One with no row has the default of how it's read, which is
// access's to say, as is which top items are the user's to set.
export abstract class CourseSettingRepository {
  // sorted by space, then key
  abstract ofUser(userId: string): Promise<CourseSetting[]>;
  // one set already takes the new mode
  abstract set(
    userId: string,
    courses: readonly CourseKey[],
    mode: CourseMode,
  ): Promise<void>;
  // none to drop is as good as dropped
  abstract reset(userId: string, courses: readonly CourseKey[]): Promise<void>;
  // a deleted user's, those kept from before modes too
  abstract removeAllOf(userId: string): Promise<void>;
}
