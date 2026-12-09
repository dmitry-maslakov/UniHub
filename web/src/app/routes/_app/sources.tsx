import { createFileRoute, redirect } from '@tanstack/react-router';

// where a user's sources were before Connections
export const Route = createFileRoute('/_app/sources')({
  beforeLoad: () => {
    throw redirect({ to: '/connections', replace: true });
  },
});
