import type { QueryClient } from '@tanstack/react-query';

// what a placement changes: the courses (one gone from the list, or back),
// the course it's in and the one it left, their items, files and how far
// they're read, a file's page (its course), and what a search finds and
// names by its course; a top folder of uploads is listed in My files
// through these too
const CHANGED = [
  '/api/courses',
  '/api/courses/{slug}',
  '/api/courses/{slug}/items',
  '/api/courses/{slug}/files',
  '/api/courses/{slug}/processing',
  '/api/files/{id}',
  '/api/search',
];

export const refreshPlacements = (queryClient: QueryClient) =>
  Promise.all(
    CHANGED.map((path) =>
      queryClient.invalidateQueries({ queryKey: ['get', path] }),
    ),
  );
