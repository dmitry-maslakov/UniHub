import { Button, Group, Stack, TextInput } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { fetchClient, type Schemas } from '@/shared/api';
import { invalidateGroups } from '../api/groups';
import { formatDomains, parseDomains } from '../lib/domains';
import { groupSchema } from '../model/schema';

// A group's name and its email domains: a verified email on one of them,
// exactly, makes a user a member
export function GroupForm({ group }: { group: Schemas['GroupResponse'] }) {
  const { t } = useTranslation('admin');
  const schema = useMemo(() => groupSchema(t), [t]);
  const queryClient = useQueryClient();
  const form = useForm<z.input<typeof schema>>({
    mode: 'uncontrolled',
    initialValues: {
      name: group.name,
      domains: formatDomains(group.emailDomains),
    },
    validate: schemaResolver(schema, { sync: true }),
  });
  const save = useMutation({
    mutationFn: ({ name, domains }: z.output<typeof schema>) =>
      fetchClient.PATCH('/api/admin/groups/{groupId}', {
        params: { path: { groupId: group.id } },
        body: { name, emailDomains: parseDomains(domains) },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('groups.notify.saved') });
      await invalidateGroups(queryClient);
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('groups.failed') }),
  });

  return (
    <form
      noValidate
      onSubmit={form.onSubmit((values) => save.mutate(schema.parse(values)))}
    >
      <Stack gap="md">
        <TextInput
          label={t('groups.form.name.label')}
          autoComplete="off"
          key={form.key('name')}
          {...form.getInputProps('name')}
        />
        <TextInput
          label={t('groups.form.domains.label')}
          description={t('groups.form.domains.help')}
          autoComplete="off"
          spellCheck={false}
          key={form.key('domains')}
          {...form.getInputProps('domains')}
        />
        <Group>
          <Button type="submit" loading={save.isPending}>
            {t('groups.form.save')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
