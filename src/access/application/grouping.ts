import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import type { CourseKey } from '../../connections/contracts.js';

// How a user reads a top item (a source's course), by the link they read it
// through (AccessScope.preference): a connection of their own, one of a
// group they subscribed to, any other of their groups', or none of them (a
// course granted them by hand; anything at all, for an admin)
export type Via = 'own' | 'subscribed' | 'group' | 'other';

const VIAS: readonly Via[] = ['own', 'subscribed', 'group'];

export const viaOf = (tier: number): Via => VIAS[tier] ?? 'other';

export interface GroupedTop extends TopItemDto {
  via: Via;
}

export interface GroupedCourse {
  // the admin's course, null for a top item that is a course of its own
  id: string | null;
  slug: string;
  name: string;
  // the connectors its top items come from, each once, by name
  sources: string[];
  tops: GroupedTop[];
  // every top item of it is one the user hid (README, Hidden courses): read
  // as any other
  hidden: boolean;
}

const keyOf = ({ space, key }: CourseKey) => JSON.stringify([space, key]);

// The courses a user reads as they see them, the same for every way in:
// how they read each top item, and which they hide. Hiding moves nothing
// and cuts no read.
export function grouped(
  courses: readonly CourseDto[],
  hidden: readonly CourseKey[],
): GroupedCourse[] {
  const hiding = new Set(hidden.map(keyOf));
  return courses.map(({ tops, ...course }) => ({
    ...course,
    sources: [
      ...new Set(tops.flatMap(({ connectorId }) => connectorId ?? [])),
    ].sort(),
    tops: tops.map((top) => ({ ...top, via: viaOf(top.tier) })),
    hidden: tops.length > 0 && tops.every((top) => hiding.has(keyOf(top))),
  }));
}

// The course a record is in, by the id of its top item
export const slugsOf = (courses: readonly GroupedCourse[]) =>
  new Map(
    courses.flatMap(({ slug, tops }) =>
      tops.map(({ itemId }) => [itemId, slug] as const),
    ),
  );
