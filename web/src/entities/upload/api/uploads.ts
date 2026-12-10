import type { QueryClient } from '@tanstack/react-query';
import { api, fetchClient } from '@/shared/api';

// how much of their quota the user keeps
export const usageQuery = () =>
  api.queryOptions('get', '/api/me/uploads/usage');

const item = (id: string) => ({ params: { path: { id } } });

// The writes to the user's uploads (README, Uploads), each by an item's id
export const uploadsApi = {
  createFolder: (title: string, parent?: string) =>
    fetchClient
      .POST('/api/me/uploads/folders', {
        body: { title, ...(parent && { parent }) },
      })
      .then(({ data }) => data!.id),
  rename: (id: string, title: string) =>
    fetchClient.PATCH('/api/me/uploads/items/{id}', {
      ...item(id),
      body: { title },
    }),
  // into a folder, or to the top (a folder alone) with null
  move: (id: string, parent: string | null) =>
    fetchClient.PATCH('/api/me/uploads/items/{id}', {
      ...item(id),
      body: { parent },
    }),
  remove: (id: string) =>
    fetchClient.DELETE('/api/me/uploads/items/{id}', item(id)),
  showIn: (id: string, course: string) =>
    fetchClient.PUT('/api/me/uploads/items/{id}/course', {
      ...item(id),
      body: { course },
    }),
  takeOut: (id: string) =>
    fetchClient.DELETE('/api/me/uploads/items/{id}/course', item(id)),
};

// what a write to the uploads may change: the courses (a top folder is
// one, or in one), their items and files, a file's page, searches that
// found it, and the usage
const CHANGED = [
  '/api/courses',
  '/api/courses/{slug}',
  '/api/courses/{slug}/items',
  '/api/courses/{slug}/files',
  '/api/files/{id}',
  '/api/search',
  '/api/me/uploads/usage',
];

export const refreshUploads = (queryClient: QueryClient) =>
  Promise.all(
    CHANGED.map((path) =>
      queryClient.invalidateQueries({ queryKey: ['get', path] }),
    ),
  );
