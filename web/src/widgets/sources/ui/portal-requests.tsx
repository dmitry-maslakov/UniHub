import {
  Anchor,
  Button,
  Group,
  Stack,
  Text,
  TextInput,
  Title,
  type TitleOrder,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Schemas } from '@/shared/api';
import { useFormat } from '@/shared/i18n';
import { webAddress } from '@/shared/lib';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
} from '@/shared/ui';
import { askFor, dropRequest } from '../api/requests';
import { requestErrorText } from '../lib/request-error';

const LIST = '/api/me/requests/{portal}';

// A source whose courses the user asks for by their address (a forge's
// public repositories): a field to add one, and those added, each read for
// this user alone, with a way to remove it.
export function PortalRequests({
  portal,
  order,
}: {
  portal: Schemas['PortalResponse'];
  order: TitleOrder;
}) {
  const { t } = useTranslation(['sources', 'common']);
  const format = useFormat();
  const queryClient = useQueryClient();
  const [address, setAddress] = useState('');
  const params = { params: { path: { portal: portal.portal } } };
  const requests = api.useQuery('get', LIST, params);
  const refresh = () =>
    Promise.all(
      [LIST, '/api/me/portals', '/api/courses'].map((path) =>
        queryClient.invalidateQueries({ queryKey: ['get', path] }),
      ),
    );
  const add = useMutation({
    mutationFn: async (typed: string) => {
      const { data } = await askFor(portal.portal, typed);
      return data;
    },
    onSuccess: async (added) => {
      setAddress('');
      notifications.show({
        message: t('requests.added', { name: added?.name }),
      });
      await refresh();
    },
  });
  const drop = useMutation({
    mutationFn: (externalId: string) => dropRequest(portal.portal, externalId),
    onSuccess: refresh,
    onError: () =>
      notifications.show({ color: 'red', message: t('requests.dropFailed') }),
  });

  const confirmDrop = (request: Schemas['RequestResponse']) =>
    modals.openConfirmModal({
      title: t('requests.confirm.title', { name: request.name }),
      children: <Text size="sm">{t('requests.confirm.body')}</Text>,
      labels: {
        confirm: t('requests.confirm.action'),
        cancel: t('common:action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => drop.mutate(request.externalId),
    });

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Title order={order}>{portal.label}</Title>
        <Text size="sm" c="dimmed">
          {t('requests.help', { label: portal.label })}
        </Text>
      </Stack>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const typed = address.trim();
          if (typed) add.mutate(typed);
        }}
      >
        <Group align="flex-end" gap="sm" wrap="wrap">
          <TextInput
            label={t('requests.label')}
            placeholder="https://github.com/owner/name"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={address}
            onChange={(event) => {
              setAddress(event.currentTarget.value);
              add.reset();
            }}
            error={add.isError ? requestErrorText(t, add.error) : undefined}
            style={{ flex: '1 1 18rem' }}
          />
          <Button type="submit" loading={add.isPending}>
            {t('requests.add')}
          </Button>
        </Group>
      </form>
      <QueryState
        query={requests}
        loading={<ListSkeleton rows={2} label={t('requests.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <EmptyState title={t('requests.empty.title')}>
            {t('requests.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <RowList label={t('requests.aria', { label: portal.label })}>
            {data.map((request) => {
              const link = webAddress(request.url);
              return (
                <Row key={request.externalId}>
                  <RowText
                    title={request.name}
                    meta={[
                      t('requests.since', {
                        date: format.date(request.createdAt),
                      }),
                      link && (
                        <Anchor
                          key="open"
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          size="sm"
                          c="dimmed"
                        >
                          {t('requests.open')}
                        </Anchor>
                      ),
                    ]}
                  />
                  <RowAction>
                    <Button
                      variant="subtle"
                      color="red"
                      size="sm"
                      loading={
                        drop.isPending && drop.variables === request.externalId
                      }
                      onClick={() => confirmDrop(request)}
                      aria-label={t('requests.removeAria', {
                        name: request.name,
                      })}
                    >
                      {t('requests.remove')}
                    </Button>
                  </RowAction>
                </Row>
              );
            })}
          </RowList>
        )}
      </QueryState>
    </Stack>
  );
}
