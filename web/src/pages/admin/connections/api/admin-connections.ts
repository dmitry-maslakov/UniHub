import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/shared/api';

// the connectors there are, with the kinds an admin connects for a group
export const adminConnectorsQuery = () =>
  api.queryOptions('get', '/api/admin/connectors');

// the groups, to name whose a connection is and to choose one
export const groupsQuery = () => api.queryOptions('get', '/api/admin/groups');

export const keysQuery = (connector: string) =>
  api.queryOptions('get', '/api/admin/connectors/{connector}/keys', {
    params: { path: { connector } },
  });

export const invalidateConnectors = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ['get', '/api/admin/connectors'] });
