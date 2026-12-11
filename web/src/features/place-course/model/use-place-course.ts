import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { placementsApi } from '../api/placements';
import type { Destination } from '../lib/destinations';
import { placementErrorKey } from '../lib/placement-error';
import { refreshPlacements } from './refresh';

// Shows a top item inside a course, for a year or every one, saying where
// it went. `first`, once it's done and before what changed is read again,
// may leave a page the top item no longer has (a course of its own placed
// is no course any longer). A failure is the caller's to show (`errorKey`)
export function usePlaceCourse(
  topItemId: string,
  { first }: { first?: (into: Destination) => unknown } = {},
) {
  const { t } = useTranslation('courses');
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({
      into,
      year,
    }: {
      into: Destination;
      year: number | null;
    }) => {
      await placementsApi.place(topItemId, into.slug, year);
    },
    onSuccess: async (_, { into }) => {
      await first?.(into);
      await refreshPlacements(queryClient);
      notifications.show({ message: t('place.done', { course: into.name }) });
    },
  });
  return {
    ...mutation,
    errorKey: mutation.isError ? placementErrorKey(mutation.error) : undefined,
  };
}
