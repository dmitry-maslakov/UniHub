import { Stack } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  EmptyState,
  ListSkeleton,
  QueryState,
  Row,
  RowLink,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import { AdminHeader } from '@/widgets/admin-header';
import { groupsQuery } from '../api/groups';
import { formatDomains } from '../lib/domains';
import { CreateGroupForm } from './create-group-form';

// The groups admins made, and a form for a new one
export function GroupsPage() {
  const { t } = useTranslation('admin');
  const { t: common } = useTranslation('common');
  const groups = useQuery(groupsQuery());
  return (
    <>
      <AdminHeader current="groups" />
      <Stack gap="xxl">
        <Section
          title={t('groups.new.title')}
          description={t('groups.new.description')}
        >
          <CreateGroupForm />
        </Section>
        <Section title={t('groups.list.title')}>
          <QueryState
            query={groups}
            loading={<ListSkeleton rows={3} label={common('state.loading')} />}
            isEmpty={(data) => !data.length}
            empty={
              <EmptyState title={t('groups.list.empty.title')}>
                {t('groups.list.empty.body')}
              </EmptyState>
            }
          >
            {(data) => (
              <RowList label={t('groups.list.aria')}>
                {data.map((group) => (
                  <Row key={group.id}>
                    <RowLink
                      to="/admin/groups/$groupId"
                      params={{ groupId: group.id }}
                    >
                      <RowText
                        title={group.name}
                        meta={[
                          group.slug,
                          group.emailDomains.length
                            ? formatDomains(group.emailDomains)
                            : t('groups.list.noDomains'),
                        ]}
                      />
                    </RowLink>
                  </Row>
                ))}
              </RowList>
            )}
          </QueryState>
        </Section>
      </Stack>
    </>
  );
}
