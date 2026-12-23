import { z } from 'zod';
import { AcademicYear, CourseSlug } from '../../../catalog/contracts.js';
import { COURSE_MODES } from '../../../connections/contracts.js';

// What the REST routes take besides a page of a list or of a text (page.ts),
// checked where the request comes in (ValidationModule): a bad one is a 400.

// where a course is found (README, Course modes)
export const courseModeBody = z.object({
  mode: z
    .enum(COURSE_MODES)
    .describe(
      'main: on My courses; search: searched by default, not listed; background: neither, read and searched when asked for',
    ),
});
export type CourseModeBody = z.output<typeof courseModeBody>;

// where a course of the user's own is shown (README, Course placement)
export const placementBody = z.object({
  into: CourseSlug.describe('a course you read, by its slug'),
  year: AcademicYear.nullable()
    .default(null)
    .describe('the academic year it is shown for there; none for all'),
});
export type PlacementBody = z.output<typeof placementBody>;
