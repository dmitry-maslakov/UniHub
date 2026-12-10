import { queryOptions } from '@tanstack/react-query';
import { fetchClient, readAllPages } from '@/shared/api';

// every item of a course (200 a page, up to 2,000): the folders of the
// user's uploads among them
export const courseItemsQuery = (slug: string) =>
  queryOptions({
    staleTime: 60_000,
    queryKey: ['get', '/api/courses/{slug}/items', { slug, all: true }],
    queryFn: async ({ signal }) => {
      const { items } = await readAllPages(async (offset, limit) => {
        const { data } = await fetchClient.GET('/api/courses/{slug}/items', {
          params: { path: { slug }, query: { offset, limit } },
          signal,
        });
        return data!;
      });
      return items;
    },
  });
