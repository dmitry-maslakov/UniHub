import {
  Alert,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { uploadsApi, type OwnFolder } from '@/entities/upload';
import { destinationsOf, TOP } from '../lib/destinations';
import type { UploadTarget } from '../model/target';
import { useUploadWrite } from '../model/use-upload-write';

// A folder or file moved into another folder, picked by its path; a folder
// to the top too
export function MoveModal({
  opened,
  onClose,
  target,
  folders,
}: {
  opened: boolean;
  onClose: () => void;
  target: UploadTarget;
  folders: readonly OwnFolder[];
}) {
  const { t } = useTranslation(['uploads', 'common']);
  const [to, setTo] = useState<string | null>(null);
  const move = useUploadWrite(
    (parent: string | null) => uploadsApi.move(target.id, parent),
    { done: () => t('uploads:move.done'), onDone: onClose },
  );
  const options = destinationsOf(target, folders, t('uploads:move.top'));
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('uploads:move.title', { name: target.name })}
      keepMounted={false}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (to) move.mutate(to === TOP ? null : to);
        }}
      >
        <Stack gap="md">
          {options.length ? (
            <Select
              label={t('uploads:move.label')}
              placeholder={t('uploads:move.placeholder')}
              data={options}
              value={to}
              onChange={setTo}
              searchable
              data-autofocus
              comboboxProps={{ withinPortal: false }}
            />
          ) : (
            <Text size="sm" c="dimmed">
              {t('uploads:move.none')}
            </Text>
          )}
          {move.errorKey && (
            <Alert color="red" role="alert">
              {t(`uploads:${move.errorKey}`)}
            </Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={onClose}>
              {t('common:action.cancel')}
            </Button>
            <Button type="submit" disabled={!to} loading={move.isPending}>
              {t('uploads:move.save')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
