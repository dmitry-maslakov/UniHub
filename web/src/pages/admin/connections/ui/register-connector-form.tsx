import { Button, Group, Select, Stack, TextInput } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ApiError, fetchClient } from '@/shared/api';
import { invalidateConnectors } from '../api/admin-connections';

// Registers an operator's own connector, which the hub calls over gRPC or
// HTTP (or which only pulls: no address)
export function RegisterConnectorForm() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const schema = useMemo(
    () =>
      z.object({
        id: z
          .string()
          .regex(
            /^[a-z][a-z0-9_-]{0,63}$/,
            t('connections.register.id.invalid'),
          ),
        transport: z.enum(['grpc', 'http']),
        url: z
          .string()
          .trim()
          .refine(
            (v) => v === '' || /^https?:\/\/\S+$/.test(v),
            t('connections.register.url.invalid'),
          ),
      }),
    [t],
  );
  const form = useForm<z.input<typeof schema>>({
    mode: 'uncontrolled',
    initialValues: { id: '', transport: 'grpc', url: '' },
    validate: schemaResolver(schema, { sync: true }),
  });
  const register = useMutation({
    mutationFn: ({ id, transport, url }: z.output<typeof schema>) =>
      fetchClient.POST('/api/admin/connectors', {
        body: { id, transport, url: url || null },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('connections.register.notify') });
      form.reset();
      await invalidateConnectors(queryClient);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409)
        form.setFieldError('id', t('connections.register.id.taken'));
      else
        notifications.show({ color: 'red', message: t('connections.failed') });
    },
  });

  return (
    <form
      noValidate
      onSubmit={form.onSubmit((values) =>
        register.mutate(schema.parse(values)),
      )}
    >
      <Stack gap="md">
        <Group align="flex-start" wrap="wrap" gap="sm">
          <TextInput
            label={t('connections.register.id.label')}
            description={t('connections.register.id.help')}
            autoComplete="off"
            spellCheck={false}
            key={form.key('id')}
            {...form.getInputProps('id')}
          />
          <Select
            label={t('connections.register.transport')}
            data={['grpc', 'http']}
            allowDeselect={false}
            key={form.key('transport')}
            {...form.getInputProps('transport')}
          />
          <TextInput
            label={t('connections.register.url.label')}
            description={t('connections.register.url.help')}
            type="url"
            autoComplete="off"
            spellCheck={false}
            key={form.key('url')}
            {...form.getInputProps('url')}
          />
        </Group>
        <Group>
          <Button type="submit" loading={register.isPending}>
            {t('connections.register.action')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
