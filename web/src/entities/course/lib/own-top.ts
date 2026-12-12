import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];

// A course of the user's own: its one top item not placed in it (`placedBy`
// null), alone or with the user's own placed in it. That top item may be
// shown inside another course (README, Course placement)
export const ownTopOf = (course: Course) => {
  const own = course.sourceCourses.filter(({ placedBy }) => placedBy === null);
  return own.length === 1 ? own[0] : undefined;
};
