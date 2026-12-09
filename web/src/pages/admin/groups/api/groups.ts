import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { api, authClient } from '@/shared/api';

export const MEMBERS_PAGE = 50;
export const CANDIDATES = 20;

// the groups there are, by name
export const groupsQuery = () => api.queryOptions('get', '/api/admin/groups');

// a page of a group's members, by email: manual ones and those the rule takes
export const membersQuery = (groupId: string, limit: number) =>
  api.queryOptions(
    'get',
    '/api/admin/groups/{groupId}/members',
    { params: { path: { groupId }, query: { limit, offset: 0 } } },
    { placeholderData: keepPreviousData },
  );

export const invalidateGroups = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ['get', '/api/admin/groups'] });

export const invalidateMembers = (queryClient: QueryClient, groupId: string) =>
  queryClient.invalidateQueries({
    queryKey: ['get', '/api/admin/groups/{groupId}/members'],
    predicate: (query) =>
      JSON.stringify(query.queryKey).includes(JSON.stringify(groupId)),
  });

// users to put in a group: by Better Auth's admin plugin, an email when the
// words have an @, a name else
export const candidatesQuery = (q: string) =>
  queryOptions({
    queryKey: ['admin', 'users', 'group-candidates', q],
    queryFn: () =>
      authClient.admin.listUsers({
        query: {
          limit: CANDIDATES,
          sortBy: 'name',
          sortDirection: 'asc',
          ...(q && {
            searchValue: q,
            searchField: q.includes('@') ? 'email' : 'name',
            searchOperator: 'contains',
          }),
        },
      }),
    placeholderData: keepPreviousData,
  });
