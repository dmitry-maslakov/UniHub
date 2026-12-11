import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useTranslation } from 'react-i18next';
import { invalidateConnections } from '@/entities/connection';
import { fetchClient } from '@/shared/api';

// What a user does to one of their connections besides configuring it: take
// it away, ask for a run of it now
export function useConnectionActions() {
  const { t } = useTranslation('connections');
  const queryClient = useQueryClient();
  const failed = () =>
    notifications.show({ color: 'red', message: t('notify.failed') });
  const remove = useMutation({
    mutationFn: (id: string) =>
      fetchClient.DELETE('/api/me/connections/{id}', {
        params: { path: { id } },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('notify.removed') });
      await invalidateConnections(queryClient);
    },
    onError: failed,
  });
  const sync = useMutation({
    mutationFn: (id: string) =>
      fetchClient.POST('/api/me/connections/{id}/sync', {
        params: { path: { id } },
      }),
    onSuccess: () => notifications.show({ message: t('notify.syncAsked') }),
    onError: failed,
  });
  return { remove, sync };
}
