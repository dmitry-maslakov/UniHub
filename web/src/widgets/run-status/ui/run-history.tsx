import { Group, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { runsQuery } from '@/entities/run';
import { useFormat } from '@/shared/i18n';
import { ListSkeleton, QueryState, Row, RowList, Section } from '@/shared/ui';
import { RunLine } from './run-line';

// The last ten runs of a connection, newest first, each with when it began
// and what started it
export function RunHistory({ connectionId }: { connectionId: string }) {
  const { t } = useTranslation('runs');
  const { dateTime } = useFormat();
  const runs = useQuery(runsQuery(connectionId));
  return (
    <Section title={t('history.title')}>
      <QueryState
        query={runs}
        loading={<ListSkeleton rows={3} label={t('history.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <Text size="sm" c="dimmed">
            {t('history.empty')}
          </Text>
        }
      >
        {(data) => (
          <RowList label={t('history.aria')}>
            {data.map((run) => (
              <Row key={run.id}>
                <Group justify="space-between" align="flex-start" w="100%">
                  <RunLine run={run} />
                  <Text size="xs" c="dimmed">
                    {[
                      dateTime(run.startedAt ?? run.createdAt),
                      t(`history.trigger.${run.trigger}`),
                    ].join(' · ')}
                  </Text>
                </Group>
              </Row>
            ))}
          </RowList>
        )}
      </QueryState>
    </Section>
  );
}
