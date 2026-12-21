import { Alert, Button, Group, Stack } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { leaveTo } from '@/shared/lib';
import { answerConsent } from '../api/consent';

// Allow or Deny. Both go to Better Auth and then, as one page to another
// (the page has no form to post), to the address it returns.
export function ConsentDecision() {
  const { t } = useTranslation('consent');
  const { searchStr } = useLocation();
  const answer = useMutation({
    mutationFn: (accept: boolean) =>
      answerConsent(accept, searchStr.replace(/^\?/, '')),
    onSuccess: (url) => leaveTo(url),
  });
  const busy = answer.isPending || answer.isSuccess;

  return (
    <Stack gap="md">
      {answer.isError && (
        <Alert color="red" role="alert">
          {t('failed')}
        </Alert>
      )}
      <Group gap="sm">
        <Button
          loading={busy && answer.variables}
          disabled={busy}
          onClick={() => answer.mutate(true)}
        >
          {t('allow')}
        </Button>
        <Button
          variant="default"
          loading={busy && !answer.variables}
          disabled={busy}
          onClick={() => answer.mutate(false)}
        >
          {t('deny')}
        </Button>
      </Group>
    </Stack>
  );
}
