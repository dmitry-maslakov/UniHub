import { Modal, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { invalidateConnections } from '@/entities/connection';
import { errorCode, type Schemas } from '@/shared/api';
import type { Submit } from '../api/configure';
import type { Answers } from '../lib/answers';
import { configureErrorText } from '../lib/configure-error';
import { ManifestForm } from './manifest-form';

// what outlasts a session takes one signed in within a day
const notFresh = (error: unknown) =>
  ['SESSION_NOT_FRESH', 'SESSION_EXPIRED'].includes(errorCode(error) ?? '');

// A connection's form: the kind's own fields. The answers go from the form
// to the request and nowhere else: not in the mutation, not in the cache.
function ConfigureForm({
  kind,
  submit,
  freshSession,
  onDone,
  onCancel,
}: {
  kind: Schemas['KindResponse'];
  freshSession: ReactNode;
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
      {send.isError && notFresh(send.error) ? (
        freshSession
      ) : (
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
      )}
    </Stack>
  );
}

// The form of a connection of `kind` in a dialog, which `submit` sends;
// closed once the connection is settled or the person gives up
export function ConfigureModal({
  title,
  kind,
  submit,
  freshSession,
  opened,
  onClose,
}: {
  title: string;
  kind: Schemas['KindResponse'];
  submit: Submit;
  // what to show when the session is too old to connect with: the way to
  // sign in again, which this modal leaves to its caller
  freshSession: ReactNode;
  opened: boolean;
  onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} keepMounted={false}>
      <ConfigureForm
        kind={kind}
        submit={submit}
        freshSession={freshSession}
        onDone={onClose}
        onCancel={onClose}
      />
    </Modal>
  );
}
