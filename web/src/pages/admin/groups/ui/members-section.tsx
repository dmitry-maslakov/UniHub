import { Badge, Button, Stack, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchClient, type Schemas } from '@/shared/api';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import { invalidateMembers, MEMBERS_PAGE, membersQuery } from '../api/groups';
import { AddMemberForm } from './add-member-form';

type Member = Schemas['GroupMemberResponse'];

// Who is in the group, those an admin put there and those the email rule
// takes, and the form that puts another by hand
export function MembersSection({ groupId }: { groupId: string }) {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(MEMBERS_PAGE);
  const members = useQuery(membersQuery(groupId, limit));
  const remove = useMutation({
    mutationFn: ({ userId }: Member) =>
      fetchClient.DELETE('/api/admin/groups/{groupId}/members/{userId}', {
        params: { path: { groupId, userId } },
      }),
    onSuccess: async (_, { name }) => {
      notifications.show({ message: t('groups.notify.removed', { name }) });
      await invalidateMembers(queryClient, groupId);
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('groups.failed') }),
  });

  const confirmRemove = (member: Member) =>
    modals.openConfirmModal({
      title: t('groups.members.remove.confirm.title', { name: member.name }),
      children: (
        <Text size="sm">{t('groups.members.remove.confirm.body')}</Text>
      ),
      labels: {
        confirm: t('groups.members.remove.confirm.action'),
        cancel: common('action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(member),
    });

  return (
    <Section
      title={t('groups.members.title')}
      description={t('groups.members.description')}
    >
      <QueryState
        query={members}
        loading={<ListSkeleton rows={3} label={common('state.loading')} />}
        isEmpty={(data) => !data.length}
        empty={
          <EmptyState title={t('groups.members.empty.title')}>
            {t('groups.members.empty.body')}
          </EmptyState>
        }
      >
        {(data) => (
          <Stack gap="sm" align="flex-start">
            <RowList label={t('groups.members.title')}>
              {data.map((member) => (
                <Row key={member.userId}>
                  <RowText
                    title={member.name}
                    badges={
                      member.source === 'rule' && (
                        <Badge variant="light">
                          {t('groups.members.byRule')}
                        </Badge>
                      )
                    }
                    meta={[member.email]}
                  />
                  {member.source === 'manual' && (
                    <RowAction>
                      <Button
                        variant="subtle"
                        color="red"
                        size="sm"
                        aria-label={t('groups.members.remove.aria', {
                          name: member.name,
                        })}
                        onClick={() => confirmRemove(member)}
                      >
                        {t('groups.members.remove.action')}
                      </Button>
                    </RowAction>
                  )}
                </Row>
              ))}
            </RowList>
            {data.length >= limit && (
              <Button
                variant="default"
                size="sm"
                loading={members.isFetching}
                onClick={() => setLimit((n) => n + MEMBERS_PAGE)}
              >
                {common('action.showMore')}
              </Button>
            )}
          </Stack>
        )}
      </QueryState>
      <AddMemberForm groupId={groupId} />
    </Section>
  );
}
