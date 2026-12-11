import { Alert, Text } from '@mantine/core';
import { IconSchool } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsAdmin } from '@/entities/session';
import { api } from '@/shared/api';
import { AnchorLink } from '@/shared/ui';
import {
  hintGroups,
  readDismissed,
  writeDismissed,
} from '../lib/school-email-hint';

// For someone in no group but everyone's while some group takes members by
// email: which group and which addresses, and where to add one. Closed, it
// stays closed on this browser. Nothing for an admin, who reads everything.
export function SchoolEmailHint() {
  const { t, i18n } = useTranslation('courses');
  const admin = useIsAdmin();
  const [dismissed, setDismissed] = useState(readDismissed);
  const groups = useQuery({
    ...api.queryOptions('get', '/api/me/groups'),
    enabled: !admin && !dismissed,
  });
  const named = hintGroups(groups.data ?? []);
  if (admin || dismissed || named.length === 0) return null;
  const list = new Intl.ListFormat(i18n.language, { type: 'disjunction' });
  return (
    <Alert
      variant="light"
      icon={<IconSchool size={20} stroke={1.75} />}
      title={t('schoolEmailHint.title', {
        groups: list.format(named.map((group) => group.name)),
      })}
      withCloseButton
      closeButtonLabel={t('schoolEmailHint.dismiss')}
      onClose={() => {
        writeDismissed();
        setDismissed(true);
      }}
    >
      <Text size="sm">
        {t('schoolEmailHint.body', {
          domains: list.format(
            named.flatMap((group) => group.emailDomains.map((d) => `@${d}`)),
          ),
        })}{' '}
        <AnchorLink to="/account" hash="school-email">
          {t('schoolEmailHint.action')}
        </AnchorLink>
      </Text>
    </Alert>
  );
}
