import { createFileRoute } from '@tanstack/react-router';
import { AdminConnectionsPage } from '@/pages/admin/connections';
import { i18n, pageHead } from '@/shared/i18n';

export const Route = createFileRoute('/_app/admin/connections')({
  head: pageHead(() => i18n.t('admin:tabs.connections')),
  component: AdminConnectionsPage,
});
