import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { type CourseMode, setMode } from '../api/set-mode';

// what a course's mode changes: the courses, the course itself, and what a
// search of the courses kept by default finds
const CHANGED = ['/api/courses', '/api/courses/{slug}', '/api/search'];

// Moves a course to a mode, or back to its default (null), saying where it
// went: it may leave the list it was in
export function useSetMode(slug: string, name: string) {
  const { t } = useTranslation('courses');
  const queryClient = useQueryClient();
  return useMutation({
    // a refusal throws (the API client's ApiError)
    mutationFn: async (mode: CourseMode | null) => {
      await setMode(slug, mode);
    },
    onSuccess: (_, mode) => {
      notifications.show({
        title: name,
        message: t(mode ? `mode.moved.${mode}` : 'mode.moved.reset'),
      });
      return Promise.all(
        CHANGED.map((path) =>
          queryClient.invalidateQueries({ queryKey: ['get', path] }),
        ),
      );
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('mode.failed') }),
  });
}
