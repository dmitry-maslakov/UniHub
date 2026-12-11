import type { Schemas } from '@/shared/api';

type Course = Schemas['CourseResponse'];

// the connector of a user's own uploads (README, Uploads)
export const UPLOADS = 'uploads';

// The user's folders of uploads among a course's source courses: each a
// top folder of theirs, by the id the uploads routes take. No one reads
// another user's uploads, so every one there is.
export const ownFoldersOf = (course: Course) =>
  course.sourceCourses.filter(({ connector }) => connector === UPLOADS);

// A course that is nothing but a folder of the user's uploads: it's listed
// in My files, not among the courses
export const isUploadsOnly = (course: Course) =>
  course.sourceCourses.length > 0 &&
  course.sourceCourses.every(({ connector }) => connector === UPLOADS);

// An item or a file of the course that is the user's own: under a folder
// of their uploads
export const isOwnIn = (
  course: Course,
  { sourceCourseId }: { sourceCourseId: string },
) => ownFoldersOf(course).some(({ id }) => id === sourceCourseId);

// A course an admin made, whose page has the user's folders shown in it
// and uploads into them: a source's course of its own has a slug of t~
// and letters
export const canHoldUploads = (course: Course) =>
  !course.slug.startsWith('t~') && !isUploadsOnly(course);
