import { createFileRoute } from '@tanstack/react-router';
import { SubscriptionsPage } from '@/pages/subscriptions';
import { i18n, pageHead } from '@/shared/i18n';

export const Route = createFileRoute('/_app/subscriptions')({
  head: pageHead(() => i18n.t('connections:subscriptions.title')),
  component: SubscriptionsPage,
});
