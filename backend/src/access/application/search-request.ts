import { z } from 'zod';
import { StoredText } from '@app/kernel';
import { CourseSlug } from '../../catalog/contracts.js';

// What a search takes, over REST and MCP alike. Coerced, as a query string
// carries text.
export const searchRequest = z.object({
  q: StoredText.min(2)
    .max(500)
    .describe(
      'words, a phrase or a code identifier; Latin or Cyrillic, with or without č ć š ž đ',
    ),
  course: CourseSlug.optional().describe('course slug: search only there'),
  type: z
    .enum(['files', 'posts'])
    .optional()
    .describe(
      'files (files and archive members) or posts only; both when absent',
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe('results, at most'),
});
export type SearchRequest = z.output<typeof searchRequest>;

// what a search of all courses covers (README, Course modes): `default`,
// the courses on My courses and in search; `all`, every course read
export const SEARCH_SCOPES = ['default', 'all'] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];

// The REST route's own: the web app's search covers the courses kept on My
// courses and in search, which MCP's never cuts
export const restSearchRequest = searchRequest.extend({
  scope: z
    .enum(SEARCH_SCOPES)
    .default('all')
    .describe(
      'default: only the courses on My courses or in search; all: every course you read, those in the background too. Ignored with `course`',
    ),
});
export type RestSearchRequest = z.output<typeof restSearchRequest>;
