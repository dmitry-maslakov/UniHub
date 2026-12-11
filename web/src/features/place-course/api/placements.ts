import { fetchClient } from '@/shared/api';

const topItem = (topItemId: string) => ({
  params: { path: { topItemId } },
});

// A course of the user's own, by its top item (a `sourceCourses[].id`),
// shown inside another course they read, for them alone and for an
// academic year or every one (README, Course placement); taken out, it's a
// course of its own again. Neither changes what anyone reads
export const placementsApi = {
  place: (topItemId: string, into: string, year: number | null) =>
    fetchClient.PUT('/api/me/placements/{topItemId}', {
      ...topItem(topItemId),
      body: { into, year },
    }),
  remove: (topItemId: string) =>
    fetchClient.DELETE('/api/me/placements/{topItemId}', topItem(topItemId)),
};
