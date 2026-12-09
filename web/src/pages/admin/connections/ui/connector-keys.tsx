import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isSessionNotFresh, SignInAgain } from '@/features/sign-in-again';
import { fetchClient, type Schemas } from '@/shared/api';
import { useFormat } from '@/shared/i18n';
import {
  CopyField,
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
} from '@/shared/ui';
import { keysQuery } from '../api/admin-connections';

type Key = Schemas['ConnectorKeyResponse'];

// An external connector's keys: the ones issued and whether they still open
// anything, one to issue and one to revoke. A key is shown once, as it is
// issued, and nowhere after.
export function ConnectorKeys({ connector }: { connector: string }) {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const { date } = useFormat();
  const queryClient = useQueryClient();
  const keys = useQuery(keysQuery(connector));
  const [issued, setIssued] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries(keysQuery(connector));
  const issue = useMutation({
    mutationFn: async () => {
      const { data } = await fetchClient.POST(
        '/api/admin/connectors/{connector}/keys',
        { params: { path: { connector } } },
      );
      return data!;
    },
    onSuccess: async ({ key }) => {
      setIssued(key);
      await refresh();
    },
    onError: (error) => {
      if (!isSessionNotFresh(error))
        notifications.show({ color: 'red', message: t('connections.failed') });
    },
  });
  const revoke = useMutation({
    mutationFn: ({ id }: Key) =>
      fetchClient.DELETE('/api/admin/connectors/{connector}/keys/{id}', {
        params: { path: { connector, id } },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('connections.keys.notify.revoked') });
      await refresh();
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('connections.failed') }),
  });
  const confirmRevoke = (key: Key) =>
    modals.openConfirmModal({
      title: t('connections.keys.revoke.confirm.title'),
      children: (
        <Text size="sm">{t('connections.keys.revoke.confirm.body')}</Text>
      ),
      labels: {
        confirm: t('connections.keys.revoke.confirm.action'),
        cancel: common('action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => revoke.mutate(key),
    });

  return (
    <Stack gap="sm">
      <QueryState
        query={keys}
        loading={<ListSkeleton rows={1} label={common('state.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <Text size="sm" c="dimmed">
            {t('connections.keys.empty')}
          </Text>
        }
      >
        {(data) => (
          <RowList label={t('connections.keys.aria', { connector })}>
            {data.map((key) => (
              <Row key={key.id}>
                <RowText
                  title={t('connections.keys.issuedOn', {
                    date: date(key.createdAt),
                  })}
                  meta={[
                    key.revokedAt
                      ? t('connections.keys.revokedOn', {
                          date: date(key.revokedAt),
                        })
                      : t('connections.keys.active'),
                  ]}
                />
                {!key.revokedAt && (
                  <RowAction>
                    <Button
                      variant="subtle"
                      color="red"
                      size="sm"
                      aria-label={t('connections.keys.revoke.aria', {
                        connector,
                      })}
                      onClick={() => confirmRevoke(key)}
                    >
                      {t('connections.keys.revoke.action')}
                    </Button>
                  </RowAction>
                )}
              </Row>
            ))}
          </RowList>
        )}
      </QueryState>
      {issued && (
        <Alert component="output" title={t('connections.keys.created.title')}>
          <Stack gap="sm">
            <Text size="sm">{t('connections.keys.created.body')}</Text>
            <CopyField
              label={t('connections.keys.created.label')}
              value={issued}
            />
            <Group>
              <Button
                size="sm"
                variant="subtle"
                color="gray"
                onClick={() => setIssued(null)}
              >
                {common('action.done')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {issue.isError && isSessionNotFresh(issue.error) ? (
        <SignInAgain message={t('connections.keys.freshSession')} />
      ) : (
        <Group>
          <Button
            variant="default"
            size="sm"
            loading={issue.isPending}
            onClick={() => issue.mutate()}
          >
            {t('connections.keys.issue', { connector })}
          </Button>
        </Group>
      )}
    </Stack>
  );
}
