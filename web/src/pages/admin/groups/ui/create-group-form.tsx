import { Button, Group, Stack, TextInput } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { ApiError, fetchClient } from '@/shared/api';
import { invalidateGroups } from '../api/groups';
import { parseDomains } from '../lib/domains';
import { createGroupSchema } from '../model/schema';

// Names a group, gives it its address and the email domains whose verified
// emails make a user a member
export function CreateGroupForm() {
  const { t } = useTranslation('admin');
  const schema = useMemo(() => createGroupSchema(t), [t]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<z.input<typeof schema>>({
    mode: 'uncontrolled',
    initialValues: { name: '', slug: '', domains: '' },
    validate: schemaResolver(schema, { sync: true }),
  });
  const create = useMutation({
    mutationFn: async ({ name, slug, domains }: z.output<typeof schema>) => {
      const { data } = await fetchClient.POST('/api/admin/groups', {
        body: { name, slug, emailDomains: parseDomains(domains) },
      });
      return data;
    },
    onSuccess: async (data) => {
      await invalidateGroups(queryClient);
      if (data)
        await navigate({
          to: '/admin/groups/$groupId',
          params: { groupId: data.id },
        });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409)
        form.setFieldError('slug', t('groups.form.slug.taken'));
      else notifications.show({ color: 'red', message: t('groups.failed') });
    },
  });

  return (
    <form
      noValidate
      onSubmit={form.onSubmit((values) => create.mutate(schema.parse(values)))}
    >
      <Stack gap="md">
        <TextInput
          label={t('groups.form.name.label')}
          autoComplete="off"
          key={form.key('name')}
          {...form.getInputProps('name')}
        />
        <TextInput
          label={t('groups.form.slug.label')}
          description={t('groups.form.slug.help')}
          autoComplete="off"
          spellCheck={false}
          key={form.key('slug')}
          {...form.getInputProps('slug')}
        />
        <TextInput
          label={t('groups.form.domains.label')}
          description={t('groups.form.domains.help')}
          placeholder="uni.example.edu"
          autoComplete="off"
          spellCheck={false}
          key={form.key('domains')}
          {...form.getInputProps('domains')}
        />
        <Group>
          <Button type="submit" loading={create.isPending}>
            {t('groups.new.action')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
