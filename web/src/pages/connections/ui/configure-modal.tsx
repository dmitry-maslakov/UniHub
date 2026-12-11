import { Modal, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { invalidateConnections } from '@/entities/connection';
import { errorCode, type Schemas } from '@/shared/api';
import type { Submit } from '../api/configure';
import type { Answers } from '../lib/answers';
import { configureErrorText } from '../lib/configure-error';
import { ManifestForm, type FormShape } from './manifest-form';

// what outlasts a session takes one signed in within a day
const notFresh = (error: unknown) =>
  ['SESSION_NOT_FRESH', 'SESSION_EXPIRED'].includes(errorCode(error) ?? '');

// A connection's form, step after step: the kind's own fields first, then
// each form the connector answers with, till it settles the connection. The
// answers of the steps before go with each step (the connector wants them
// all), kept here and nowhere else: not in the mutation, not in the cache.
function Steps({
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
  const [form, setForm] = useState<FormShape & { step?: string }>({
    title: kind.title,
    text: kind.description,
    fields: kind.fields,
  });
  // from the form to the request, never through the mutation's variables
  const sent = useRef<Answers>({});
  const settled = useRef<Answers>({});
  const send = useMutation({
    mutationFn: () => submit(form.step, sent.current),
    onSuccess: async (data) => {
      settled.current = sent.current;
      sent.current = {};
      if (data.form) {
        setForm(data.form);
        return;
      }
      settled.current = {};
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
          key={form.step ?? ''}
          form={form}
          submitLabel={
            kind.stepped ? t('action.continue') : t('action.connect')
          }
          pending={send.isPending}
          error={send.isError ? configureErrorText(t, send.error) : undefined}
          onSubmit={(answers) => {
            sent.current = { ...settled.current, ...answers };
            send.mutate();
          }}
          onCancel={onCancel}
        />
      )}
    </Stack>
  );
}

// The form of a connection of `kind` in a dialog, which `submit` sends the
// steps of; closed once the connection is settled or the person gives up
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
  // sign in again, which this feature leaves to its caller
  freshSession: ReactNode;
  opened: boolean;
  onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} keepMounted={false}>
      <Steps
        kind={kind}
        submit={submit}
        freshSession={freshSession}
        onDone={onClose}
        onCancel={onClose}
      />
    </Modal>
  );
}
