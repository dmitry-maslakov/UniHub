import { Button, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { connectorsQuery } from '@/entities/connection';
import { SignInAgain } from '@/features/sign-in-again';
import type { Schemas } from '@/shared/api';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import { configureOwn } from '../api/configure';
import { ConfigureModal } from './configure-modal';

type Connector = Schemas['ConnectorResponse'];
type Kind = Schemas['KindResponse'];

// The connectors a user may connect and the kinds of each: a kind they
// have and may have once only is said so, not offered
export function AddSection({
  mine,
}: {
  mine: readonly Schemas['ConnectionResponse'][];
}) {
  const { t } = useTranslation('connections');
  const connectors = useQuery(connectorsQuery());
  const [chosen, setChosen] = useState<{
    connector: Connector;
    kind: Kind;
  } | null>(null);
  const has = (connector: Connector, kind: Kind) =>
    mine.some((c) => c.connector === connector.id && c.kind === kind.id);

  return (
    <Section title={t('add.title')} description={t('add.description')}>
      <QueryState
        query={connectors}
        loading={<ListSkeleton rows={2} label={t('add.loading')} />}
        isEmpty={(data) => !data.some((c) => c.kinds.length)}
        empty={
          <EmptyState title={t('add.empty.title')}>
            {t('add.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <Stack gap="lg">
            {data
              .filter((connector) => connector.kinds.length)
              .map((connector) => (
                <Stack key={connector.id} gap="xs">
                  <Title order={3}>{connector.title}</Title>
                  {connector.description && (
                    <Text size="sm" c="dimmed" maw="60ch">
                      {connector.description}
                    </Text>
                  )}
                  {connector.personal && (
                    <Text size="sm" c="dimmed" maw="60ch">
                      {t('add.personal')}
                    </Text>
                  )}
                  <RowList label={`${t('add.aria')}: ${connector.title}`}>
                    {connector.kinds.map((kind) => {
                      const taken = !kind.multiple && has(connector, kind);
                      return (
                        <Row key={kind.id}>
                          <RowText
                            title={kind.title}
                            meta={[kind.description, taken && t('add.haveOne')]}
                          />
                          {!taken && (
                            <RowAction>
                              <Button
                                variant="default"
                                size="sm"
                                aria-label={t('add.actionAria', {
                                  kind: kind.title,
                                  connector: connector.title,
                                })}
                                onClick={() => setChosen({ connector, kind })}
                              >
                                {t('add.action')}
                              </Button>
                            </RowAction>
                          )}
                        </Row>
                      );
                    })}
                  </RowList>
                </Stack>
              ))}
          </Stack>
        )}
      </QueryState>
      {chosen && (
        <ConfigureModal
          title={t('add.dialog', {
            connector: chosen.connector.title,
            kind: chosen.kind.title,
          })}
          kind={chosen.kind}
          submit={configureOwn(chosen.connector.id, chosen.kind.id)}
          freshSession={<SignInAgain message={t('freshSession')} />}
          opened
          onClose={() => setChosen(null)}
        />
      )}
    </Section>
  );
}
