import { Switch } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ConnectionBadge, orderConnections } from '@/entities/connection';
import {
  EmptyState,
  ListSkeleton,
  PageTitle,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
} from '@/shared/ui';
import { subscriptionsQuery, useSetSubscribed } from '../api/subscriptions';

// The connections of the user's groups, which they read through whether
// they subscribe or not, each with the switch that has a search cover it by
// default
export function SubscriptionsPage() {
  const { t } = useTranslation('connections');
  const list = useQuery(subscriptionsQuery());
  const set = useSetSubscribed();
  return (
    <>
      <PageTitle description={t('subscriptions.description')}>
        {t('subscriptions.title')}
      </PageTitle>
      <QueryState
        query={list}
        loading={<ListSkeleton rows={3} label={t('subscriptions.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <EmptyState title={t('subscriptions.empty.title')}>
            {t('subscriptions.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <RowList label={t('subscriptions.aria')}>
            {orderConnections(data).map((connection) => (
              <Row key={connection.id}>
                <RowText
                  title={connection.label}
                  badges={<ConnectionBadge status={connection.status} />}
                  meta={[
                    t(
                      connection.subscribed
                        ? 'subscriptions.subscribed'
                        : 'subscriptions.notSubscribed',
                    ),
                  ]}
                />
                <RowAction>
                  <Switch
                    aria-label={t('subscriptions.switchAria', {
                      label: connection.label,
                    })}
                    checked={connection.subscribed}
                    disabled={set.isPending}
                    onChange={(event) =>
                      set.mutate({
                        id: connection.id,
                        subscribed: event.currentTarget.checked,
                      })
                    }
                  />
                </RowAction>
              </Row>
            ))}
          </RowList>
        )}
      </QueryState>
    </>
  );
}
