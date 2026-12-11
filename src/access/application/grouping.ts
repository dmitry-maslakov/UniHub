import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import {
  COURSE_MODES,
  type CourseKey,
  type CourseMode,
  type CoursePlacement,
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

// Who put a top item in the course it's in: an admin's link, or the user's
// own placement (README, Course placement); null for a course of its own
export type PlacedBy = 'admin' | 'you';

export interface GroupedTop extends TopItemDto {
  via: Via;
  // its setting, null for none (its default, by `via`)
  set: CourseMode | null;
  placedBy: PlacedBy | null;
  // the user placed it elsewhere, which an admin's link outdoes
  overridden: boolean;
}

export interface GroupedCourse {
  // the admin's course, null for a top item that is a course of its own
  id: string | null;
  slug: string;
  name: string;
  // the connectors its top items come from, each once, by name
  sources: string[];
  // its own, then those the user placed in it (`placedBy` you)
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

export const keyOf = ({ space, key }: CourseKey) =>
  JSON.stringify([space, key]);

// how far a placement into a course that is placed itself is followed
export const MAX_STEPS = 8;

const byName = new Intl.Collator('und', { numeric: true });

// as catalog orders a course's top items: by year, those that span years
// last, then by title
const byYear = (a: TopItemDto, b: TopItemDto) =>
  (a.year ?? Infinity) - (b.year ?? Infinity) ||
  byName.compare(a.title, b.title) ||
  (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0);

// The course each top item the user placed ends up in (README, Course
// placement), of catalog's courses: an admin's link comes first, so one an
// admin linked stays where it is; else its placement's target, an admin's
// course by its id or the course its anchor ends up in, followed for
// MAX_STEPS anchors at most. A target the user doesn't read, a cycle or a
// longer chain leaves the top item where it was, a course of its own; and
// one placed into a course that stays where it was goes there
function placing(
  courses: readonly CourseDto[],
  placements: readonly CoursePlacement[],
) {
  const homeOf = new Map(
    courses.flatMap((course) =>
      course.tops.map((top) => [keyOf(top), course] as const),
    ),
  );
  const byId = new Map(
    courses.flatMap((course) => (course.id ? [[course.id, course]] : [])),
  );
  const placementOf = new Map(placements.map((p) => [keyOf(p), p]));

  return (start: string): CourseDto => {
    const home = homeOf.get(start)!;
    const chain = [start];
    for (let at = start; ;) {
      const atHome = homeOf.get(at)!;
      const placement = placementOf.get(at);
      if (atHome.id !== null || !placement) return atHome;
      if ('courseId' in placement.into)
        return byId.get(placement.into.courseId) ?? atHome;
      const next = keyOf(placement.into.anchor);
      // the anchor not read: `at` stays a course of its own
      if (!homeOf.has(next)) return atHome;
      // a cycle: each in it stays a course of its own, and what leads into
      // it goes where it starts
      const looped = chain.indexOf(next);
      if (looped === 0) return home;
      if (looped > 0) return homeOf.get(next)!;
      if (chain.length > MAX_STEPS) return home;
      chain.push(next);
      at = next;
    }
  };
}

// The courses a user reads as they see them, the same for every way in:
// how they read each top item, where they find each course (a mode moves
// nothing and cuts no read), and the courses of theirs they placed in
// others (a placement gives no access: a top item is moved only among
// those the user reads). A course of its own placed elsewhere is gone as
// a course: its top item is in its host after the host's own, by year.
export function grouped(
  courses: readonly CourseDto[],
  settings: readonly CourseSetting[],
  placements: readonly CoursePlacement[],
  admin: boolean,
): GroupedCourse[] {
  const setOf = new Map(settings.map((s) => [keyOf(s), s.mode]));
  const placed = new Map(placements.map((p) => [keyOf(p), p]));
  const hostOf = placing(courses, placements);
  const read = (
    top: TopItemDto,
    placedBy: PlacedBy | null,
    overridden = false,
  ): GroupedTop => ({
    ...top,
    via: viaOf(top.tier, admin),
    set: setOf.get(keyOf(top)) ?? null,
    placedBy,
    overridden,
  });

  const guests = new Map<CourseDto, GroupedTop[]>();
  const moved = new Set<string>();
  for (const course of courses) {
    if (course.id !== null) continue;
    for (const top of course.tops) {
      const placement = placed.get(keyOf(top));
      if (!placement) continue;
      const host = hostOf(keyOf(top));
      if (host === course) continue;
      moved.add(keyOf(top));
      guests.set(host, [
        ...(guests.get(host) ?? []),
        read({ ...top, year: placement.year }, 'you'),
      ]);
    }
  }

  return courses.flatMap((course) => {
    const own = course.tops.filter((top) => !moved.has(keyOf(top)));
    if (course.tops.length && !own.length) return [];
    return [
      groupedCourse(course, [
        ...own.map((top) =>
          course.id === null
            ? read(top, null)
            : read(top, 'admin', placed.has(keyOf(top))),
        ),
        ...(guests.get(course) ?? []).sort(byYear),
      ]),
    ];
  });
}

// a course with its top items as the user reads them, and its mode of
// theirs
function groupedCourse(
  { id, slug, name }: CourseDto,
  tops: GroupedTop[],
): GroupedCourse {
  const mode = modeOfAll(tops.map(({ via, set }) => set ?? DEFAULT_MODES[via]));
  const modeSet = tops.some(({ set }) => set !== null);
  return {
    id,
    slug,
    name,
    sources: [
      ...new Set(tops.flatMap(({ connectorId }) => connectorId ?? [])),
    ].sort(),
    tops,
    mode,
    defaultMode: modeOfAll(tops.map(({ via }) => DEFAULT_MODES[via])),
    modeSet,
    hidden: modeSet && mode === 'background',
  };
}
