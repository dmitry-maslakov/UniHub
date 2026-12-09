import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];

const byName = new Intl.Collator('und', { numeric: true });

// A course of the user's own: read through a connection of theirs, a group
// they subscribed to, or a course an admin gave them; one with no source
// course yet is theirs too. What only another of their groups lets them read
// is available, but not theirs until they subscribe.
export const isMine = ({ sourceCourses }: Course) =>
  sourceCourses.length === 0 ||
  sourceCourses.some(({ via }) => via !== 'group');

export const sortedByName = (courses: readonly Course[]) =>
  courses.toSorted((a, b) => byName.compare(a.name, b.name));

// The courses the list shows, by name: the user's own, or with `everything`
// all they may read, the ones they hide apart in both
export const shownOf = (courses: readonly Course[], everything: boolean) =>
  sortedByName(
    courses.filter(
      (course) => !course.hidden && (everything || isMine(course)),
    ),
  );

export const hiddenOf = (courses: readonly Course[]) =>
  sortedByName(courses.filter(({ hidden }) => hidden));

// how many more courses `everything` would show
export const extraCount = (courses: readonly Course[]) =>
  courses.filter((course) => !course.hidden && !isMine(course)).length;

// the years a course's source courses are for, oldest first
export const yearsOf = (sourceCourses: readonly { year: number | null }[]) =>
  [...new Set(sourceCourses.flatMap(({ year }) => year ?? []))]
    .sort((a, b) => a - b)
    .join(' · ');
