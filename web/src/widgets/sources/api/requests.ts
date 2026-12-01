import { fetchClient } from '@/shared/api';

// a course asked for by its address, as the user typed it
export const askFor = (portal: string, address: string) =>
  fetchClient.POST('/api/me/requests/{portal}', {
    params: { path: { portal } },
    body: { address },
  });

// one asked for, no longer
export const dropRequest = (portal: string, externalId: string) =>
  fetchClient.DELETE('/api/me/requests/{portal}/{externalId}', {
    params: { path: { portal, externalId } },
  });
