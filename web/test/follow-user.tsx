import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { followUser } from '@/entities/session';

// the app's own keeping of the cache to one user, for as long as the app is
// rendered
export function FollowUser({ queryClient }: { queryClient: QueryClient }) {
  useEffect(() => followUser(queryClient), [queryClient]);
  return null;
}
