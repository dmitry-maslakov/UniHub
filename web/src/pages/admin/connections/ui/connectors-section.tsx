import { Badge, Stack } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  Row,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import { adminConnectorsQuery } from '../api/admin-connections';
import { ConnectorKeys } from './connector-keys';

// The connectors there are, and for each one run by an operator, the keys
// it opens the hub with
export function ConnectorsSection() {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const connectors = useQuery(adminConnectorsQuery());
  return (
    <Section
      title={t('connections.connectors.title')}
      description={t('connections.connectors.description')}
    >
      <QueryState
        query={connectors}
        loading={<ListSkeleton rows={2} label={common('state.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <EmptyState title={t('connections.connectors.empty.title')}>
            {t('connections.connectors.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <Stack gap="lg">
            <RowList label={t('connections.connectors.aria')}>
              {data.map((connector) => (
                <Row key={connector.id}>
                  <RowText
                    title={connector.id}
                    badges={
                      !connector.described && (
                        <Badge color="yellow" variant="light">
                          {t('connections.connectors.notDescribed')}
                        </Badge>
                      )
                    }
                    meta={[
                      t(
                        `connections.connectors.transport.${connector.transport}`,
                      ),
                      t(`connections.connectors.trust.${connector.trust}`),
                      connector.url,
                    ]}
                  />
                </Row>
              ))}
            </RowList>
            {data
              .filter((connector) => connector.transport !== 'builtin')
              .map((connector) => (
                <Section
                  key={connector.id}
                  title={t('connections.keys.title', {
                    connector: connector.id,
                  })}
                  description={t('connections.keys.description')}
                >
                  <ConnectorKeys connector={connector.id} />
                </Section>
              ))}
          </Stack>
        )}
      </QueryState>
    </Section>
  );
}
