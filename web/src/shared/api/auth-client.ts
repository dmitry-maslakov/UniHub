import { oauthProviderClient } from '@better-auth/oauth-provider/client';
import { passkeyClient } from '@better-auth/passkey/client';
import {
  adminClient,
  deviceAuthorizationClient,
} from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

// Better Auth on the hub's own origin, /api/auth. A failed call throws, as
// TanStack Query expects. oauthProviderClient carries the signed query an
// OAuth client sends to /sign-in into the sign-in call itself.
export const authClient = createAuthClient({
  plugins: [
    deviceAuthorizationClient(),
    oauthProviderClient(),
    // the user's role, which the session carries
    adminClient(),
    // signing in with a passkey, and the account's own (add, list, remove)
    passkeyClient(),
  ],
  fetchOptions: { throw: true },
});

export type Session = typeof authClient.$Infer.Session;
