import { isUploadsOnly } from '@/entities/upload';
import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];

export interface Destination {
  slug: string;
  name: string;
}

const byName = new Intl.Collator('und', { numeric: true });

// The course a top item is in now: its own, or the one it's placed in
export const courseHolding = (
  courses: readonly Course[],
  topItemId: string,
): Course | undefined =>
  courses.find(({ sourceCourses }) =>
    sourceCourses.some(({ id }) => id === topItemId),
  );

// Where a top item may be shown: every course the user reads, by name, but
// the one it's in now and a folder of uploads alone (which My files moves
// folders into); the suggested one (`suggestedInto`) first, apart, when
// it's among them
export function destinationsFor(
  courses: readonly Course[],
  topItemId: string,
  suggested?: { slug: string } | null,
) {
  const here = courseHolding(courses, topItemId)?.slug;
  const all = courses
    .filter((course) => course.slug !== here && !isUploadsOnly(course))
    .map(({ slug, name }): Destination => ({ slug, name }))
    .sort((a, b) => byName.compare(a.name, b.name));
  const first = all.find(({ slug }) => slug === suggested?.slug);
  return {
    suggested: first ?? null,
    others: first ? all.filter((course) => course !== first) : all,
  };
}
