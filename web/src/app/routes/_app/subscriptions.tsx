import { createFileRoute, redirect } from '@tanstack/react-router';

// where a group's sources were subscribed to before course modes: their
// courses start in the background, under My courses
export const Route = createFileRoute('/_app/subscriptions')({
  beforeLoad: () => {
    throw redirect({ to: '/', search: { show: 'background' }, replace: true });
  },
});
