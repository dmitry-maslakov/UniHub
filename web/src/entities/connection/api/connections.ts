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

// the connections of the groups, as an admin keeps them
export const groupConnectionsQuery = () =>
  api.queryOptions('get', '/api/admin/connections');

// after anything that changes what a list of connections shows, a group's
// subscriptions included
export const invalidateConnections = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ['get', '/api/me/connections'] }),
    queryClient.invalidateQueries({
      queryKey: ['get', '/api/admin/connections'],
    }),
    queryClient.invalidateQueries({
      queryKey: ['get', '/api/me/subscriptions'],
    }),
  ]);
