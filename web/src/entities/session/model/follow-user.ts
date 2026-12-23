import { notifications } from '@mantine/notifications';
import { hashKey, type QueryClient } from '@tanstack/react-query';
import type { Session } from '@/shared/api';
import { sessionQuery } from '../api/session-query';

// Keeps the cache to one user: once the session is read as someone else's or
// no one's, all else in the cache goes, requests under way too, before a
// render sees the new session, and so do the notes on screen. The browser's
// other tabs share its cookie: told who it is now, one that has someone else
// reads the session again. Returns what stops it.
export function followUser(queryClient: QueryClient) {
  const sessionHash = hashKey(sessionQuery().queryKey);
  const tabs = new BroadcastChannel('unihub.session');
  // kept here, as signing out clears the session from the cache too
  let userId: string | undefined;

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.query.queryHash !== sessionHash) return;
    const session = event.query.state.data as Session | null;
    if (session?.user.id === userId) return;
    if (userId) {
      queryClient.removeQueries({
        predicate: (query) => query !== event.query,
      });
      notifications.clean();
    }
    userId = session?.user.id;
    tabs.postMessage(userId);
  });
  tabs.onmessage = ({ data }: MessageEvent<string | undefined>) => {
    if (data !== userId) void queryClient.invalidateQueries(sessionQuery());
  };

  return () => {
    unsubscribe();
    tabs.close();
  };
}
