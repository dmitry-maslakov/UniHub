import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/shared/api';

// the connectors a user may connect with, each with the kinds they may make
export const connectorsQuery = () => api.queryOptions('get', '/api/connectors');

// the user's own connections
export const myConnectionsQuery = () =>
  api.queryOptions('get', '/api/me/connections');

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
