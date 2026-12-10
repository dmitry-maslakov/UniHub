import { Alert, Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useTranslation } from 'react-i18next';
import type { UploadErrorKey } from '@/entities/upload';

// A name asked for in a dialog: a new folder's, or a new one for a folder
// or file; the hub's refusal under it
export function NameModal({
  opened,
  onClose,
  title,
  initial = '',
  save,
  pending,
  errorKey,
  onSave,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  initial?: string;
  save: string;
  pending: boolean;
  errorKey?: UploadErrorKey;
  onSave: (name: string) => void;
}) {
  const { t } = useTranslation(['uploads', 'common']);
  const form = useForm({
    mode: 'uncontrolled',
    initialValues: { name: initial },
    validate: {
      name: (v) => (v.trim() ? null : t('uploads:name.required')),
    },
  });
  return (
    <Modal opened={opened} onClose={onClose} title={title} keepMounted={false}>
      <form
        noValidate
        onSubmit={form.onSubmit(({ name }) => onSave(name.trim()))}
      >
        <Stack gap="md">
          <TextInput
            label={t('uploads:rename.label')}
            data-autofocus
            maxLength={255}
            key={form.key('name')}
            {...form.getInputProps('name')}
          />
          {errorKey && (
            <Alert color="red" role="alert">
              {t(`uploads:${errorKey}`)}
            </Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={onClose}>
              {t('common:action.cancel')}
            </Button>
            <Button type="submit" loading={pending}>
              {save}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
