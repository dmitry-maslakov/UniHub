import { queryOptions } from '@tanstack/react-query';
import { authClient } from '@/shared/api';

// the passkeys the user signs in with
export const passkeysQuery = () =>
  queryOptions({
    queryKey: ['auth', 'passkeys'],
    queryFn: () => authClient.passkey.listUserPasskeys(),
  });
