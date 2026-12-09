import { Badge, Group, Progress, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { isActive, needsReconnect, progressOf, type Run } from '@/entities/run';
import { useFormat } from '@/shared/i18n';
import { AnchorLink } from '@/shared/ui';
import { failKey, statusColor } from '../lib/status-color';

// One run: its status, how far a running one is, and what a failed or
// partial one says; the failure's text is the source's, shown as text
export function RunLine({ run, first }: { run: Run; first?: boolean }) {
  const { t } = useTranslation('runs');
  const { count, dateTime } = useFormat();
  const percent = progressOf(run);
  const active = isActive(run);
  return (
    <Stack gap={6} maw="60ch">
      <Group gap="xs" align="center">
        <Badge color={statusColor(run.status)} variant="light">
          {t(`status.${run.status}`)}
        </Badge>
        {active && first && (
          <Text size="sm" c="dimmed">
            {t('firstRun')}
          </Text>
        )}
      </Group>
      {run.status === 'running' && (
        <>
          <Text size="sm" c="dimmed">
            {percent === null
              ? t('progress.plain', {
                  upserts: count(run.upserts),
                  blobs: count(run.blobs),
                })
              : t('progress.withEstimate', {
                  upserts: count(run.upserts),
                  expected: count(run.expected),
                  blobs: count(run.blobs),
                })}
          </Text>
          <Progress
            size={4}
            value={percent ?? 100}
            animated={percent === null}
            aria-label={t('progress.aria')}
          />
        </>
      )}
      {run.status === 'failed' && (
        <Text size="sm">
          {t(failKey(run.failCode))}{' '}
          {needsReconnect(run) && (
            <AnchorLink to="/sources">{t('failed.reconnect')}</AnchorLink>
          )}
        </Text>
      )}
      {run.status === 'partial' && <Text size="sm">{t('partial')}</Text>}
      {(run.status === 'failed' || run.status === 'partial') &&
        run.failMessage && (
          <Text size="xs" c="dimmed">
            {run.failMessage}
          </Text>
        )}
      {run.retryAfter && run.status === 'failed' && (
        <Text size="xs" c="dimmed">
          {t('retryAfter', { when: dateTime(run.retryAfter) })}
        </Text>
      )}
    </Stack>
  );
}
