import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { groupConnectionsQuery, orderConnections } from '@/entities/connection';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  RowList,
  Section,
} from '@/shared/ui';
import { ConnectionRow } from '@/widgets/connection-row';
import { adminConnectorsQuery, groupsQuery } from '../api/admin-connections';

// The connections admins keep for groups, each with the group it is for;
// connected again, read now and removed as a user's own are
export function GroupConnectionsSection() {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const connections = useQuery(groupConnectionsQuery());
  const connectors = useQuery(adminConnectorsQuery());
  const groups = useQuery(groupsQuery());
  const groupName = (id: string) =>
    groups.data?.find((group) => group.id === id)?.name ?? id;
  const kinds = (connectors.data ?? []).map((connector) => ({
    id: connector.id,
    title: connector.id,
    kinds: connector.groupKinds,
  }));
  return (
    <Section
      title={t('connections.list.title')}
      description={t('connections.list.description')}
    >
      <QueryState
        query={connections}
        loading={<ListSkeleton rows={2} label={common('state.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <EmptyState title={t('connections.list.empty.title')}>
            {t('connections.list.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <RowList label={t('connections.list.aria')}>
            {orderConnections(data).map((connection) => (
              <ConnectionRow
                key={connection.id}
                connection={connection}
                kinds={kinds}
                note={t('connections.list.forGroup', {
                  group: groupName(connection.owner.id),
                })}
              />
            ))}
          </RowList>
        )}
      </QueryState>
    </Section>
  );
}
