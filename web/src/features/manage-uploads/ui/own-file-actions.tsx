import { Button, Group } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMyFiles } from '@/entities/upload';
import type { UploadTarget } from '../model/target';
import { useTargetActions } from '../model/use-target-actions';
import { type Dialog, TargetModals } from './target-modals';

// What a file of the user's own uploads offers on its page: renamed, moved
// to another of their folders, deleted (`onRemoved` then)
export function OwnFileActions({
  target,
  onRemoved,
}: {
  target: UploadTarget;
  onRemoved: () => void;
}) {
  const { t } = useTranslation('uploads');
  const [dialog, setDialog] = useState<Dialog>(null);
  const actions = useTargetActions(target, { onRemoved });
  const { query } = useMyFiles();
  const open = (next: Dialog) => {
    actions.rename.reset();
    setDialog(next);
  };
  return (
    <>
      <Group gap="xs">
        <Button
          variant="subtle"
          size="compact-sm"
          onClick={() => open('rename')}
        >
          {t('actions.rename')}
        </Button>
        <Button
          variant="subtle"
          size="compact-sm"
          onClick={() => open('move')}
          disabled={!query.data}
        >
          {t('actions.move')}
        </Button>
        <Button
          variant="subtle"
          size="compact-sm"
          color="red"
          onClick={actions.confirmRemove}
          loading={actions.remove.isPending}
        >
          {t('actions.delete')}
        </Button>
      </Group>
      <TargetModals
        dialog={dialog}
        onClose={() => setDialog(null)}
        target={target}
        actions={actions}
        folders={query.data?.folders ?? []}
      />
    </>
  );
}
