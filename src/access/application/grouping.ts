import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import {
  COURSE_MODES,
  type CourseKey,
  type CourseMode,
  type CourseSetting,
} from '../../connections/contracts.js';

// How a user reads a top item (a source's course), by the link they read it
// through (AccessScope.preference): a connection of their own, one of their
// groups', or neither: a course an admin granted them by hand, or, for an
// admin, anything else they read by being one
export type Via = 'own' | 'group' | 'granted' | 'admin';

const TIERS: readonly Via[] = ['own', 'group'];

export const viaOf = (tier: number, admin: boolean): Via =>
  TIERS[tier] ?? (admin ? 'admin' : 'granted');

// A top item's mode with no setting of the user's (README, Course modes):
// what they connected or were given is on My courses, what they read only
// as a group's member or an admin is in the background
export const DEFAULT_MODES: Readonly<Record<Via, CourseMode>> = {
  own: 'main',
  granted: 'main',
  group: 'background',
  admin: 'background',
};

// the higher of the two: main over search over background
const higher = (a: CourseMode, b: CourseMode) =>
  COURSE_MODES.indexOf(a) <= COURSE_MODES.indexOf(b) ? a : b;

// a course's mode of its top items' (each a setting or its default): the
// highest of them, main for a course with none
export const modeOfAll = (modes: readonly CourseMode[]): CourseMode =>
  modes.length ? modes.reduce(higher) : 'main';

export interface GroupedTop extends TopItemDto {
  via: Via;
  // its setting, null for none (its default, by `via`)
  set: CourseMode | null;
}

export interface GroupedCourse {
  // the admin's course, null for a top item that is a course of its own
  id: string | null;
  slug: string;
  name: string;
  // the connectors its top items come from, each once, by name
  sources: string[];
  tops: GroupedTop[];
  // where the user finds it (README, Course modes): the highest of its top
  // items' settings, each one with none at its default
  mode: CourseMode;
  // what it would be with none of its top items set
  defaultMode: CourseMode;
  // some top item of it is set
  modeSet: boolean;
  // set to the background, as hiding was (the old routes' and clients'):
  // read as any other
  hidden: boolean;
}

const keyOf = ({ space, key }: CourseKey) => JSON.stringify([space, key]);

// The courses a user reads as they see them, the same for every way in:
// how they read each top item, and where they find each course. A mode
// moves nothing and cuts no read.
export function grouped(
  courses: readonly CourseDto[],
  settings: readonly CourseSetting[],
  admin: boolean,
): GroupedCourse[] {
  const setOf = new Map(settings.map((s) => [keyOf(s), s.mode]));
  return courses.map(({ tops, ...course }) => {
    const read = tops.map((top) => ({
      ...top,
      via: viaOf(top.tier, admin),
      set: setOf.get(keyOf(top)) ?? null,
    }));
    const mode = modeOfAll(
      read.map(({ via, set }) => set ?? DEFAULT_MODES[via]),
    );
    const modeSet = read.some(({ set }) => set !== null);
    return {
      ...course,
      sources: [
        ...new Set(tops.flatMap(({ connectorId }) => connectorId ?? [])),
      ].sort(),
      tops: read,
      mode,
      defaultMode: modeOfAll(read.map(({ via }) => DEFAULT_MODES[via])),
      modeSet,
      hidden: modeSet && mode === 'background',
    };
  });
}
