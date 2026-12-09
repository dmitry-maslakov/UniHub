import { Stack } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  connectorsQuery,
  myConnectionsQuery,
  orderConnections,
} from '@/entities/connection';
import {
  EmptyState,
  ListSkeleton,
  PageTitle,
  QueryState,
  RowList,
} from '@/shared/ui';
import { ConnectionRow } from '@/widgets/connection-row';
import { RunStatus } from '@/widgets/run-status';
import { AddSection } from './add-section';

// The user's own connections, and the sources they may connect another of
export function ConnectionsPage() {
  const { t } = useTranslation('connections');
  const mine = useQuery(myConnectionsQuery());
  const connectors = useQuery(connectorsQuery());
  return (
    <>
      <PageTitle description={t('description')}>{t('title')}</PageTitle>
      <Stack gap="xxl">
        <QueryState
          query={mine}
          loading={<ListSkeleton rows={2} label={t('loading')} />}
          isEmpty={(data) => !data.length}
          empty={
            <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
          }
        >
          {(data) => (
            <RowList label={t('list.aria')}>
              {orderConnections(data).map((connection) => (
                <ConnectionRow
                  key={connection.id}
                  connection={connection}
                  kinds={connectors.data ?? []}
                  status={<RunStatus connectionId={connection.id} />}
                />
              ))}
            </RowList>
          )}
        </QueryState>
        <AddSection mine={mine.data ?? []} />
      </Stack>
    </>
  );
}
