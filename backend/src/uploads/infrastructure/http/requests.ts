import { z } from 'zod';
import { AcademicYear, CourseSlug } from '../../../catalog/contracts.js';

// What the uploads routes take, checked where the request comes in
// (ValidationModule): a bad one is a 400, never a run. A name's own rules
// (no slashes) are the domain's (Title), which answers INVALID_UPLOAD.

const title = z.string().max(1024).describe('its name, 1 to 255 characters');
const itemId = z.uuid();

export const idParam = { schema: itemId };

export const newFolder = z.object({
  title,
  parent: itemId
    .optional()
    .describe('the folder it goes in, by its id; none for the top'),
});

export const itemChange = z
  .object({
    title: title.optional(),
    parent: itemId
      .nullable()
      .optional()
      .describe(
        'the folder it goes in, by its id; null for the top (a folder alone); none where it is',
      ),
  })
  .refine((c) => c.title !== undefined || c.parent !== undefined, {
    message: 'a title, a parent or both',
  });

// the course a top folder is shown in
export const inCourse = z.object({
  course: CourseSlug.describe('a course you read, by its slug'),
  // none for all its years
  year: AcademicYear.nullable().default(null),
});
