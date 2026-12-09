import { Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isFirstRun, latestOf, runsQuery } from '@/entities/run';
import { QueryState, TextSkeleton } from '@/shared/ui';
import { RunLine } from './run-line';

// A connection's state, as its last run says it: waiting, reading with how
// far it got, up to date, read in part, or failed (a refused sign-in asks
// to connect again). Asked again while a run goes on.
export function RunStatus({ connectionId }: { connectionId: string }) {
  const { t } = useTranslation('runs');
  const runs = useQuery(runsQuery(connectionId));
  return (
    <QueryState
      query={runs}
      loading={<TextSkeleton lines={1} label={t('history.loading')} />}
      isEmpty={(data) => !data.length}
      empty={
        <Text size="sm" c="dimmed">
          {t('history.empty')}
        </Text>
      }
    >
      {(data) => <RunLine run={latestOf(data)!} first={isFirstRun(data)} />}
    </QueryState>
  );
}
