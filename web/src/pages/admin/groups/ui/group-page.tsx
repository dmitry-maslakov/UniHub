import { Button, Stack, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { fetchClient } from '@/shared/api';
import {
  AnchorLink,
  ListSkeleton,
  NotFoundState,
  PageTitle,
  QueryState,
  Section,
} from '@/shared/ui';
import { groupsQuery, invalidateGroups } from '../api/groups';
import { GroupForm } from './group-form';
import { MembersSection } from './members-section';

const route = getRouteApi('/_app/admin/groups/$groupId');

// A group: its name and email domains, who is in it, and its removal. It is
// the group's entry of the list, which says whether it is there at all.
export function GroupPage() {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const { groupId } = route.useParams();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const groups = useQuery(groupsQuery());
  const back = <AnchorLink to="/admin/groups">{t('groups.back')}</AnchorLink>;
  const remove = useMutation({
    mutationFn: () =>
      fetchClient.DELETE('/api/admin/groups/{groupId}', {
        params: { path: { groupId } },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('groups.notify.deleted') });
      await invalidateGroups(queryClient);
      await navigate({ to: '/admin/groups' });
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('groups.failed') }),
  });

  return (
    <QueryState
      query={groups}
      loading={<ListSkeleton label={common('state.loading')} />}
      isEmpty={(data) => !data.some((group) => group.id === groupId)}
      empty={
        <NotFoundState
          title={t('groups.notFound.title')}
          description={t('groups.notFound.description')}
          back={back}
        />
      }
    >
      {(data) => {
        const group = data.find(({ id }) => id === groupId);
        return (
          group && (
            <>
              <PageTitle
                description={
                  <>
                    {group.slug} · {back}
                  </>
                }
              >
                {group.name}
              </PageTitle>
              <Stack gap="xxl">
                <Section title={t('groups.edit.title')}>
                  <GroupForm key={group.id} group={group} />
                </Section>
                <MembersSection groupId={group.id} />
                <Section
                  title={t('groups.delete.title')}
                  description={t('groups.delete.description')}
                >
                  <div>
                    <Button
                      color="red"
                      variant="light"
                      loading={remove.isPending}
                      onClick={() =>
                        modals.openConfirmModal({
                          title: t('groups.delete.confirm.title', {
                            name: group.name,
                          }),
                          children: (
                            <Text size="sm">
                              {t('groups.delete.confirm.body')}
                            </Text>
                          ),
                          labels: {
                            confirm: t('groups.delete.confirm.action'),
                            cancel: common('action.keep'),
                          },
                          confirmProps: { color: 'red' },
                          onConfirm: () => remove.mutate(),
                        })
                      }
                    >
                      {t('groups.delete.action')}
                    </Button>
                  </div>
                </Section>
              </Stack>
            </>
          )
        );
      }}
    </QueryState>
  );
}
