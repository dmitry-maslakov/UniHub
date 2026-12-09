import { api } from '@/shared/api';
import { HISTORY_LENGTH, whileRunning } from '../lib/run-state';

// A connection's last runs, newest first, asked for again while one goes
// on. Shared by everything that shows a connection's state.
export const runsQuery = (connectionId: string) =>
  api.queryOptions(
    'get',
    '/api/me/connections/{id}/runs',
    {
      params: { path: { id: connectionId }, query: { limit: HISTORY_LENGTH } },
    },
    { refetchInterval: ({ state }) => whileRunning(state.data) },
  );
