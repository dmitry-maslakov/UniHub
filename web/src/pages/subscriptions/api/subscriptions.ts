import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, fetchClient } from '@/shared/api';

// the connections of the user's groups, and which of them they subscribed to
export const subscriptionsQuery = () =>
  api.queryOptions('get', '/api/me/subscriptions');

// Subscribes to a group's connection or stops: the list is read again
// either way, so the switch shows what the hub holds
export function useSetSubscribed() {
  const { t } = useTranslation('connections');
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, subscribed }: { id: string; subscribed: boolean }) => {
      const params = { params: { path: { id } } };
      return subscribed
        ? fetchClient.PUT('/api/me/subscriptions/{id}', params)
        : fetchClient.DELETE('/api/me/subscriptions/{id}', params);
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: ['get', '/api/me/subscriptions'],
      }),
    onError: () =>
      notifications.show({
        color: 'red',
        message: t('subscriptions.failed'),
      }),
  });
}
