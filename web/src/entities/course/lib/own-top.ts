import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];

// A course of the user's own: one top item no admin linked (`placedBy`
// null), alone or with the user's own placed in it. That top item may be
// shown inside another course (README, Course placement); undefined for
// an admin's course
export const ownTopOf = (course: Course) => {
  const own = course.sourceCourses.filter(({ placedBy }) => placedBy === null);
  return own.length === 1 &&
    !course.sourceCourses.some(({ placedBy }) => placedBy === 'admin')
    ? own[0]
    : undefined;
};
