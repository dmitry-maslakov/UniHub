import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { UPLOADS } from '@/entities/upload';
import type { Schemas } from '@/shared/api';
import { placementsApi } from '../api/placements';
import { placementErrorKey } from '../lib/placement-error';
import { refreshPlacements } from './refresh';

type Source = Schemas['SourceCourseResponse'];

// the note once it's out: one the user placed leaves the course (`course`,
// by name), a course of its own again or, a folder of uploads, in My files
// alone; one an admin put there stays, the user's placement of it gone
const doneKey = ({ connector, overridden }: Source) =>
  overridden
    ? 'place.removed.overridden'
    : connector === UPLOADS
      ? 'place.removed.folder'
      : 'place.removed.course';

// Takes the user's placement of a source course away. `onDone` once what
// changed is read again (where focus goes, its row gone); a failure is a
// red note
export function useRemovePlacement(
  course: string,
  { onDone }: { onDone?: () => void } = {},
) {
  const { t } = useTranslation('courses');
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (source: Source) => {
      await placementsApi.remove(source.id);
    },
    onSuccess: async (_, source) => {
      notifications.show({ message: t(doneKey(source), { course }) });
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
