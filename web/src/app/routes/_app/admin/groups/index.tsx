import { createFileRoute } from '@tanstack/react-router';
import { GroupsPage } from '@/pages/admin/groups';
import { i18n, pageHead } from '@/shared/i18n';

export const Route = createFileRoute('/_app/admin/groups/')({
  head: pageHead(() => i18n.t('admin:tabs.groups')),
  component: GroupsPage,
});
