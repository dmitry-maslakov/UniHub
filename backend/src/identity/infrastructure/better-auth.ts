import { Logger } from '@nestjs/common';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { admin, bearer, deviceAuthorization, jwt } from 'better-auth/plugins';
import { createCimdClientDiscovery } from '@better-auth/cimd';
import { mcp } from '@better-auth/mcp';
import { passkey } from '@better-auth/passkey';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { setSessionCookie } from 'better-auth/cookies';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Mail, Mailer } from '../domain/mailer.js';
import { ADMIN_ROLE } from '../domain/reader.js';

// the web app's own sign-in by QR: the screen that asked gets its session
// as a cookie, as any sign-in in a browser does; other clients keep the token
export const WEB_DEVICE_CLIENT = 'unihub-web';

// our own apps that may sign in by QR code (device authorization)
export const DEVICE_CLIENTS = [WEB_DEVICE_CLIENT, 'unihub-app'];

// what MCP's tools take of an OAuth client: reading courses, read-only
export const MCP_SCOPES = ['courses:read'];

// What an app is told to ask for, by a 401's challenge and /api/mcp's
// resource metadata: MCP's scope, and offline_access, the authorization
// server's, for a refresh token. An app that asks for what the resource
// names (ChatGPT) would get none otherwise, and sign in again every hour.
export const ASKED_SCOPES = [...MCP_SCOPES, 'offline_access'];

// /api/mcp as OAuth names it, the resource its access tokens are bound to
// (RFC 8707): exactly the URL a user gives an AI app
export const mcpResource = (baseURL: string) =>
  new URL('/api/mcp', baseURL).href;

// a screen signed in by QR not to be remembered (`?remember=false`) gets
// what an email sign-in with `rememberMe` false does: a session of a day,
// as Better Auth makes one (createSession), and a cookie that ends with the
// browser
const FORGOTTEN_AFTER_SECONDS = 24 * 60 * 60;
const forgetsWebScreen = (
  ctx?: {
    path?: string;
    query?: unknown;
    body?: unknown;
  } | null,
) =>
  ctx?.path === '/device/token' &&
  (ctx.query as { remember?: unknown } | undefined)?.remember === 'false' &&
  (ctx.body as { client_id?: unknown } | undefined)?.client_id ===
    WEB_DEVICE_CLIENT;

export interface AuthDeps {
  prisma: PrismaClient;
  mailer: Mailer;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  // headers that carry the client's address, for Better Auth's limits;
  // unset, its default
  clientIpHeaders?: string[];
  google?: { clientId: string; clientSecret: string };
  // how OAuth clients' metadata documents are fetched (CIMD)
  fetchClientMetadata: ClientMetadataResourceFetch;
  // once a user's delete has committed: what other modules keep of them goes
  onUserDeleted: (userId: string) => void;
}

const logger = new Logger('Auth');

export function createAuth({
  prisma,
  mailer,
  secret,
  baseURL,
  trustedOrigins,
  clientIpHeaders,
  google,
  fetchClientMetadata,
  onUserDeleted,
}: AuthDeps) {
  // not awaited, so how long sending takes doesn't tell whether an account
  // exists (Better Auth's advice)
  const send = (mail: Mail) =>
    void mailer
      .send(mail)
      .catch((err: unknown) =>
        logger.error(`mail to ${mail.to} failed`, err as Error),
      );

  // A new password ends what MCP clients got under the old one, OAuth
  // refresh tokens (a JWT access token ends within the hour) and the
  // consents, so an app let in has to be let in again, and the passkeys, so
  // the user adds theirs again: a stolen session, or a screen signed in by
  // QR, may have let an app in or added a passkey of its own, and neither
  // needs a session to work. The plugins have no call for all of a user's;
  // they keep them in the database only (no secondaryStorage here), so this
  // is all of them.
  const dropHeldCredentials = (userId: string) =>
    prisma.$transaction([
      prisma.oauthRefreshToken.deleteMany({ where: { userId } }),
      prisma.oauthConsent.deleteMany({ where: { userId } }),
      prisma.passkey.deleteMany({ where: { userId } }),
    ]);

  // An app the user let in, cut off: what it holds goes with the consent,
  // before the consent (which names the app) is deleted. Better Auth 1.7's
  // delete-consent leaves the app's refresh tokens working.
  const dropAppCredentials = async (userId: string, consentId: string) => {
    const consent = await prisma.oauthConsent.findFirst({
      where: { id: consentId, userId },
      select: { clientId: true },
    });
    if (!consent) return;
    await prisma.$transaction([
      prisma.oauthRefreshToken.deleteMany({
        where: { userId, clientId: consent.clientId },
      }),
      prisma.oauthAccessToken.deleteMany({
        where: { userId, clientId: consent.clientId },
      }),
    ]);
  };

  const auth = betterAuth({
    secret,
    baseURL,
    trustedOrigins,
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    // jwt()'s JWT for a session: OAuth's access tokens are the only JWTs
    // (Better Auth's MCP docs)
    disabledPaths: ['/token'],
    // Better Auth skips origin checks under NODE_ENV=test; on here, tests see
    // what production does
    advanced: {
      disableOriginCheck: false,
      ...(clientIpHeaders && {
        ipAddress: { ipAddressHeaders: clientIpHeaders },
      }),
      // work that can wait until the response is out (mail, rate-limit bookkeeping)
      backgroundTasks: {
        handler: (task) =>
          void task.catch((err: unknown) =>
            logger.error('background task failed', err as Error),
          ),
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      // a stolen session, or a screen signed in by QR, ends with a reset
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await dropHeldCredentials(user.id);
      },
      sendResetPassword: async ({ user, url }) =>
        send({
          to: user.email,
          subject: 'Reset your UniHub password',
          text: `To set a new password, open ${url}`,
        }),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) =>
        send({
          to: user.email,
          subject: 'Confirm your email for UniHub',
          text: `To confirm your email, open ${url}`,
        }),
    },
    socialProviders: google ? { google } : {},
    // A session lasts a year from when it was last used (its end moved on
    // at most once a day), so whoever comes back now and then stays signed
    // in; one not to be remembered keeps its day (FORGOTTEN_AFTER_SECONDS),
    // never moved on while it comes by its cookie, whose dont_remember
    // cookie stops the refresh. Nothing asks for a recent sign-in: freshAge
    // 0 turns off every Better Auth check of it (listing sessions,
    // unlinking a sign-in method, deleting the account)
    session: {
      expiresIn: 365 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      freshAge: 0,
    },
    // users delete their own account: with their password, or their
    // session alone when they have none (Google)
    user: { deleteUser: { enabled: true } },
    // run once the delete has committed (Better Auth queues them after its
    // transaction), so nothing goes for a user still there
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            if (forgetsWebScreen(ctx))
              return {
                data: {
                  ...session,
                  expiresAt: new Date(
                    Date.now() + FORGOTTEN_AFTER_SECONDS * 1000,
                  ),
                },
              };
          },
        },
      },
      user: {
        delete: {
          after: async (user) => {
            onUserDeleted(user.id);
            await dropHeldCredentials(user.id);
          },
        },
      },
    },
    hooks: {
      // Before hooks all get the request as it came, before bearer() turns a
      // token into the cookie, so the session is read through auth.api,
      // which runs bearer() first
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.headers) return;
        // a user with a password gives it to delete the account (Better Auth
        // checks one only when it's sent)
        if (ctx.path === '/delete-user') {
          const session = await auth.api.getSession({
            headers: ctx.headers,
            query: { disableRefresh: true },
          });
          const password = (ctx.body as { password?: unknown } | undefined)
            ?.password;
          if (
            session &&
            !password &&
            (await prisma.account.count({
              where: { userId: session.user.id, providerId: 'credential' },
            })) > 0
          )
            throw new APIError('BAD_REQUEST', {
              code: 'PASSWORD_REQUIRED',
              message: 'Enter your password to delete your account',
            });
        }
        // expired device codes only pile up otherwise (Better Auth removes
        // one only when it is polled)
        if (ctx.path === '/device/code')
          await prisma.deviceCode.deleteMany({
            where: { expiresAt: { lt: new Date() } },
          });
        // an app revoked loses its refresh tokens with its consent
        if (ctx.path === '/oauth2/delete-consent') {
          const session = await auth.api.getSession({
            headers: ctx.headers,
            query: { disableRefresh: true },
          });
          const id = (ctx.body as { id?: unknown } | undefined)?.id;
          if (session && typeof id === 'string')
            await dropAppCredentials(session.user.id, id);
        }
      }),
      // the other ways to a new password: the user's own change, an admin's
      after: createAuthMiddleware(async (ctx) => {
        if (isAPIError(ctx.context.returned)) return;
        // device authorization hands out a token and no cookie; the web
        // app's own screen needs one, ending with the browser when it's not
        // to be remembered
        if (
          ctx.path === '/device/token' &&
          ctx.context.newSession &&
          (ctx.body as { client_id?: unknown } | undefined)?.client_id ===
            WEB_DEVICE_CLIENT
        )
          await setSessionCookie(
            ctx,
            ctx.context.newSession,
            forgetsWebScreen(ctx),
          );
        const userId =
          ctx.path === '/change-password'
            ? ctx.context.session?.user.id
            : ctx.path === '/admin/set-user-password'
              ? (ctx.body as { userId?: string }).userId
              : undefined;
        if (!userId) return;
        const byAdmin = ctx.path === '/admin/set-user-password';
        // Better Auth keeps the user's sessions when an admin sets the
        // password. They end before the rest goes, so none adds a credential,
        // and again after it, for one opened by a credential meanwhile
        if (byAdmin) {
          await ctx.context.internalAdapter.deleteUserSessions(userId);
          await prisma.deviceCode.deleteMany({ where: { userId } });
        }
        await dropHeldCredentials(userId);
        if (byAdmin)
          await ctx.context.internalAdapter.deleteUserSessions(userId);
      }),
    },
    plugins: [
      // user roles: an admin decides who reads which course
      admin({ adminRoles: [ADMIN_ROLE] }),
      // a session token in Authorization, for apps and API clients without
      // cookies, and for the token device sign-in hands out
      bearer(),
      // sign in by QR: a new screen shows a code, a signed-in phone approves it
      deviceAuthorization({
        validateClient: (clientId) => DEVICE_CLIENTS.includes(clientId),
        // the web app's approve page, on the hub's own origin
        verificationUri: '/device',
      }),
      // signs OAuth access tokens, its keys at /api/auth/jwks; no JWT in a
      // session's headers either (Better Auth's MCP docs)
      jwt({ disableSettingJwtHeader: true }),
      // passkeys: a signed-in user adds them on the Account page, and signs
      // in with one on /sign-in. The relying party is the plugin's default:
      // the base URL's host, and its origin or one TRUSTED_ORIGINS lists
      // exactly (the web app's dev server); a banned user gets no session by
      // one, as by any sign-in (admin()'s session hook). A new password
      // ends them (dropHeldCredentials)
      passkey({ rpName: 'UniHub' }),
      // MCP clients (claude.ai, Claude Desktop and Code, ChatGPT) by OAuth
      // 2.1: a user signs in on the web app's /sign-in and lets the app in
      // on its /consent, and the app gets a JWT access token for /api/mcp
      // alone (1 hour) and a refresh token, replaced on every use (30 days).
      // Its issuer is /api/auth, its discovery documents are served at the
      // root (WellKnownController). No openid: no ID tokens or UserInfo
      mcp({
        resource: mcpResource(baseURL),
        scopes: ASKED_SCOPES,
        // its row, which the provider writes on the first request, with its
        // scopes named: Prisma takes no null for a list
        resources: [
          {
            identifier: mcpResource(baseURL),
            allowedScopes: ASKED_SCOPES,
          },
        ],
        // no client_credentials: every token is a user's
        grantTypes: ['authorization_code', 'refresh_token'],
        loginPage: '/sign-in',
        consentPage: '/consent',
        // no client is made, read or changed through the API, by anyone
        // signed in (the provider's default): apps come by CIMD alone,
        // which registers them without this check
        clientPrivileges: () => false,
        // per address and path: Claude's and ChatGPT's backends refresh all
        // their users' tokens from a few addresses
        rateLimit: { token: { window: 60, max: 300 } },
        // An app registers by its Client ID Metadata Document alone: its
        // client_id is the https URL of it, fetched when it first comes and
        // again after an hour. No dynamic registration, which would make a
        // client per connection anyone may ask for. Given to the provider
        // here, the way @better-auth/cimd documents beside its cimd()
        // plugin: the plugin hands the provider a new extension each time it
        // starts, which the provider refuses as a second CIMD when the CLI
        // starts the auth again from its options
        extensions: [
          {
            clientDiscovery: createCimdClientDiscovery({
              fetchClientMetadataResource: fetchClientMetadata,
              metadataProfile: 'mcp-2026-07-28',
            }),
          },
        ],
      }),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
