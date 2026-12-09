import { Button, Group } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchClient } from '@/shared/api';
import { type Option, RemoteSelect } from '@/shared/ui';
import { candidatesQuery, invalidateMembers } from '../api/groups';

type Candidate = Option & { name: string };

// Puts a user, found by email or name, in the group by hand
export function AddMemberForm({ groupId }: { groupId: string }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Candidate | null>(null);
  // a new select once someone is added
  const [round, setRound] = useState(0);
  const found = useQuery(candidatesQuery(q));
  const items = useMemo<Candidate[]>(
    () =>
      (found.data?.users ?? []).map((u) => ({
        value: u.id,
        name: u.name,
        label: `${u.name} · ${u.email}`,
      })),
    [found.data],
  );
  const add = useMutation({
    mutationFn: ({ value: userId }: Candidate) =>
      fetchClient.PUT('/api/admin/groups/{groupId}/members/{userId}', {
        params: { path: { groupId, userId } },
      }),
    onSuccess: async (_, { name }) => {
      notifications.show({ message: t('groups.notify.added', { name }) });
      setChosen(null);
      setRound((n) => n + 1);
      await invalidateMembers(queryClient, groupId);
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('groups.failed') }),
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen) add.mutate(chosen);
      }}
    >
      <Group align="flex-end" wrap="wrap" gap="sm">
        <RemoteSelect
          key={round}
          label={t('groups.members.form.label')}
          placeholder={t('groups.members.form.placeholder')}
          nothing={t('groups.members.form.nothing')}
          items={items}
          fetching={found.isFetching}
          failed={found.isError}
          chosen={chosen}
          onChoose={setChosen}
          onQuery={setQ}
        />
        <Button
          variant="default"
          type="submit"
          disabled={!chosen}
          loading={add.isPending}
        >
          {t('groups.members.form.action')}
        </Button>
      </Group>
    </form>
  );
}
