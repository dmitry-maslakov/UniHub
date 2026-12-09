import { z } from 'zod';
import {
  AcademicYear,
  CourseName,
  Slug,
  TopItemKey,
} from '../../domain/values.js';

// What the admin routes take, each value checked against its own rules
// (ValidationModule): a bad one is a 400, never a command.

export const newCourse = z.object({ slug: Slug, name: CourseName });

// a top item linked to a course, by its space and key
export const courseLink = TopItemKey.extend({
  course: Slug,
  // none for a top item that spans years
  year: AcademicYear.nullable().default(null),
});

// a top item to unlink, in the query string
export const topItem = TopItemKey;
