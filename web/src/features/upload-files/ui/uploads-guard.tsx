import { Button, Group, Modal, Text } from '@mantine/core';
import { useBlocker } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

// While uploads go, leaving the page (a link, back, closing the tab) asks
// first: it would cancel them
export function UploadsGuard({ going }: { going: boolean }) {
  const { t } = useTranslation('uploads');
  const blocker = useBlocker({
    shouldBlockFn: () => going,
    enableBeforeUnload: () => going,
    withResolver: true,
  });
  return (
    <Modal
      opened={blocker.status === 'blocked'}
      onClose={() => blocker.reset?.()}
      title={t('leave.title')}
    >
      <Text size="sm">{t('leave.body')}</Text>
      <Group justify="flex-end" gap="sm" mt="md">
        <Button variant="default" onClick={() => blocker.reset?.()}>
          {t('leave.stay')}
        </Button>
        <Button color="red" onClick={() => blocker.proceed?.()}>
          {t('leave.go')}
        </Button>
      </Group>
    </Modal>
  );
}
