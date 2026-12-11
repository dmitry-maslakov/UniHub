import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { placementsApi } from '../api/placements';
import { placementErrorKey } from '../lib/placement-error';
import { refreshPlacements } from './refresh';

// Takes a course the user placed out of the course it's in, `course` by
// name: a course of its own again. `onDone` once what changed is read
// again (where focus goes, its row gone); a failure is a red note
export function useRemovePlacement(
  course: string,
  { onDone }: { onDone?: () => void } = {},
) {
  const { t } = useTranslation('courses');
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (topItemId: string) => {
      await placementsApi.remove(topItemId);
    },
    onSuccess: async () => {
      notifications.show({ message: t('place.removed', { course }) });
      await refreshPlacements(queryClient);
      onDone?.();
    },
    onError: (error) =>
      notifications.show({
        color: 'red',
        message: t(placementErrorKey(error)),
      }),
  });
}
