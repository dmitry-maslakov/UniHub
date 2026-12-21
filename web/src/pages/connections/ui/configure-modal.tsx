import { Modal, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { invalidateConnections } from '@/entities/connection';
import type { Schemas } from '@/shared/api';
import type { Submit } from '../api/configure';
import type { Answers } from '../lib/answers';
import { configureErrorText } from '../lib/configure-error';
import { ManifestForm } from './manifest-form';

// A connection's form: the kind's own fields. The answers go from the form
// to the request and nowhere else: not in the mutation, not in the cache.
function ConfigureForm({
  kind,
  submit,
  onDone,
  onCancel,
}: {
  kind: Schemas['KindResponse'];
  submit: Submit;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('connections');
  const queryClient = useQueryClient();
  const sent = useRef<Answers>({});
  const send = useMutation({
    mutationFn: () => submit(sent.current),
    onSuccess: async () => {
      notifications.show({ message: t('notify.connected') });
      await invalidateConnections(queryClient);
      onDone();
    },
    onSettled: () => {
      sent.current = {};
    },
  });

  return (
    <Stack gap="md">
      <ManifestForm
        form={{
          title: kind.title,
          text: kind.description,
          fields: kind.fields,
        }}
        submitLabel={t('action.connect')}
        pending={send.isPending}
        error={send.isError ? configureErrorText(t, send.error) : undefined}
        onSubmit={(answers) => {
          sent.current = answers;
          send.mutate();
        }}
        onCancel={onCancel}
      />
    </Stack>
  );
}

// The form of a connection of `kind` in a dialog, which `submit` sends;
// closed once the connection is settled or the person gives up
export function ConfigureModal({
  title,
  kind,
  submit,
  opened,
  onClose,
}: {
  title: string;
  kind: Schemas['KindResponse'];
  submit: Submit;
  opened: boolean;
  onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} keepMounted={false}>
      <ConfigureForm
        kind={kind}
        submit={submit}
        onDone={onClose}
        onCancel={onClose}
      />
    </Modal>
  );
}
