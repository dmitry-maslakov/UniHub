import { createFileRoute } from '@tanstack/react-router';
import { ConnectionsPage } from '@/pages/connections';
import { i18n, pageHead } from '@/shared/i18n';

export const Route = createFileRoute('/_app/connections')({
  head: pageHead(() => i18n.t('connections:title')),
  component: ConnectionsPage,
});
