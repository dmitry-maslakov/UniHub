import { z } from 'zod';
import { StoredText } from '@app/kernel';
import { COURSE_MODES } from '../../../connections/contracts.js';
import { pageSchema } from '../../application/page.js';

// What the REST routes take besides a page of a list or of a text (page.ts),
// checked where the request comes in (ValidationModule): a bad one is a 400.

// a user's id (Better Auth's) or a course's (catalog's): text postgres can
// keep, since a NUL would fail the lookup with a 500
export const recordId = StoredText.min(1);

// A page of the top items to link, and the words their titles are to have:
// none, or blank, for every one
export const linkableSchema = pageSchema.extend({
  q: StoredText.trim()
    .max(200)
    .optional()
    .describe(
      "words in a top item's title, in any case, with or without diacritics",
    ),
});

// where a course is found (README, Course modes)
export const courseModeBody = z.object({
  mode: z
    .enum(COURSE_MODES)
    .describe(
      'main: on My courses; search: searched by default, not listed; background: neither, read and searched when asked for',
    ),
});
export type CourseModeBody = z.output<typeof courseModeBody>;
