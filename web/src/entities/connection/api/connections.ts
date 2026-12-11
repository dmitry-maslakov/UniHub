import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/shared/api';

// the connectors a user may connect with, each with the kinds they may make
export const connectorsQuery = () => api.queryOptions('get', '/api/connectors');

// The user's own connections, as they connect them: a perUser one (their
// uploads') is the hub's to make and write to, never configured again or
// read now, and My files keeps it
export const myConnectionsQuery = () =>
  api.queryOptions('get', '/api/me/connections', undefined, {
    select: (data) => data.filter(({ perUser }) => !perUser),
  });

// after anything that changes what the list of connections shows
export const invalidateConnections = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ['get', '/api/me/connections'] });
