import { api } from '@/shared/api';

// The connectors the user may connect, which also name where a course comes
// from. Rarely changes, so shared and kept for a while.
export const connectorsQuery = () =>
  api.queryOptions('get', '/api/connectors', undefined, {
    staleTime: 5 * 60_000,
  });
