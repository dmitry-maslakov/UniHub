import { Badge } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '@/shared/api';

// Where a connection stands, said only when it isn't working: an active
// one needs no badge
export function ConnectionBadge({
  status,
}: {
  status: Schemas['ConnectionResponse']['status'];
}) {
  const { t } = useTranslation('connections');
  if (status === 'active') return null;
  return (
    <Badge color={status === 'rejected' ? 'red' : 'gray'} variant="light">
      {t(`status.${status}`)}
    </Badge>
  );
}
