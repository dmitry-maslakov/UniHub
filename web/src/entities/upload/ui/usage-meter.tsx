import { Progress, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/shared/i18n';
import { usageQuery } from '../api/uploads';

// How much of their quota the user's files keep: the bytes as a bar, the
// files and folders counted under it. Nothing until it's known
export function UsageMeter() {
  const { t } = useTranslation('uploads');
  const { size, count } = useFormat();
  const usage = useQuery(usageQuery());
  if (!usage.data) return null;
  const { bytes, maxBytes, items, maxItems } = usage.data;
  const share = maxBytes > 0 ? Math.min(100, (100 * bytes) / maxBytes) : 0;
  const label = t('usage.bytes', { used: size(bytes), max: size(maxBytes) });
  return (
    <Stack gap={6} maw="24rem">
      <Text size="sm" fw={500}>
        {t('usage.label')}
        <Text span size="sm" c="dimmed" fw={400}>
          {' · '}
          {label}
        </Text>
      </Text>
      <Progress
        value={share}
        size="sm"
        aria-label={`${t('usage.label')}: ${label}`}
      />
      <Text size="sm" c="dimmed">
        {t('usage.items', {
          count: items,
          max: count(maxItems),
        })}
      </Text>
    </Stack>
  );
}
