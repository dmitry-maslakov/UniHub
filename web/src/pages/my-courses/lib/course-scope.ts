import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];
type Mode = Course['mode'];

const byName = new Intl.Collator('und', { numeric: true });

export const sortedByName = (courses: readonly Course[]) =>
  courses.toSorted((a, b) => byName.compare(a.name, b.name));

// The courses by where the user keeps them (README, Course modes), each list
// by name: `main` the list of My courses, `search` and `background` the
// sections under it. A course with no source course yet is `main`, as the
// hub says
export const byMode = (
  courses: readonly Course[],
): Record<Mode, readonly Course[]> => {
  const sorted = sortedByName(courses);
  return {
    main: sorted.filter(({ mode }) => mode === 'main'),
    search: sorted.filter(({ mode }) => mode === 'search'),
    background: sorted.filter(({ mode }) => mode === 'background'),
  };
};

// the section to point to when none is on My courses: the background,
// where a group's courses are by default, else search only; none when both
// are empty
export const sectionToShow = (
  modes: Record<Mode, readonly Course[]>,
): 'search' | 'background' | null =>
  modes.background.length > 0
    ? 'background'
    : modes.search.length > 0
      ? 'search'
      : null;

// the years a course's source courses are for, oldest first
export const yearsOf = (sourceCourses: readonly { year: number | null }[]) =>
  [...new Set(sourceCourses.flatMap(({ year }) => year ?? []))]
    .sort((a, b) => a - b)
    .join(' · ');
