import { Logger } from '@nestjs/common';
import { betterAuth } from 'better-auth';
import {
  APIError,
  createAuthMiddleware,
  freshSessionMiddleware,
  isAPIError,
} from 'better-auth/api';
import { admin, bearer, deviceAuthorization, jwt } from 'better-auth/plugins';
import { apiKey } from '@better-auth/api-key';
import { createCimdClientDiscovery } from '@better-auth/cimd';
import { mcp } from '@better-auth/mcp';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { setSessionCookie } from 'better-auth/cookies';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { affectsMembership } from '../domain/groups.js';
import { FRESH_AGE_SECONDS } from '../domain/fresh-session.js';
import type { Mail, Mailer } from '../domain/mailer.js';
import { ADMIN_ROLE } from '../domain/reader.js';

// the web app's own sign-in by QR: the screen that asked gets its session
// as a cookie, as any sign-in in a browser does; other clients keep the token
export const WEB_DEVICE_CLIENT = 'unihub-web';

// our own apps that may sign in by QR code (device authorization)
export const DEVICE_CLIENTS = [WEB_DEVICE_CLIENT, 'unihub-app'];

// what a session does that outlasts it: makes an API key, approves a
// screen's sign-in by QR, which gives that screen a session of its own, or
// lets an AI app in by OAuth, which keeps it in by refresh tokens
const FRESH_SESSION_PATHS = [
  '/api-key/create',
  '/device/approve',
  '/oauth2/consent',
];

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

// 90 days; the plugin reads it in seconds, whatever its docs say
export const API_KEY_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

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
  // Once a user's email, its verification or their ban has changed, or they
  // are gone: their groups may have, and the epoch must go up before the
  // request answers (ban, unban, email change and verification all come
  // through Better Auth). Awaited.
  onUserStandingChanged: (userId: string) => Promise<void>;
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
  onUserStandingChanged,
}: AuthDeps) {
  // not awaited, so how long sending takes doesn't tell whether an account
  // exists (Better Auth's advice)
  const send = (mail: Mail) =>
    void mailer
      .send(mail)
      .catch((err: unknown) =>
        logger.error(`mail to ${mail.to} failed`, err as Error),
      );

  // A new password ends what MCP clients got under the old one, API keys
  // and OAuth refresh tokens (a JWT access token ends within the hour), and
  // the consents, so an app let in has to be let in again: a stolen session,
  // or a screen signed in by QR, may have let some in, and none needs a
  // session to work. Neither plugin has a call for all of a user's; both
  // keep them in the database only (no secondaryStorage here), so this is
  // all of them.
  const dropAgentCredentials = (userId: string) =>
    prisma.$transaction([
      prisma.apikey.deleteMany({ where: { referenceId: userId } }),
      prisma.oauthRefreshToken.deleteMany({ where: { userId } }),
      prisma.oauthConsent.deleteMany({ where: { userId } }),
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

  // the updates that set what groups depend on, by the endpoint that made
  // them (the after hook is not told what was set)
  const touchingMembership = new WeakSet<object>();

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
      // work that can wait until the response is out (API key bookkeeping)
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
        await dropAgentCredentials(user.id);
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
    // Better Auth's default, set here as the hub's routes check the same
    // (FreshSession)
    session: { freshAge: FRESH_AGE_SECONDS },
    // users delete their own account: with their password, or a session
    // signed in within freshAge when they have none (Google)
    user: { deleteUser: { enabled: true } },
    // run once the delete has committed (Better Auth queues them after its
    // transaction), so nothing goes for a user still there. API keys name
    // their user without a relation, so they go here.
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
        update: {
          before: async (data, ctx) => {
            if (ctx && affectsMembership(data)) touchingMembership.add(ctx);
          },
          // no endpoint (a script) knows nothing of what it set: assume it
          after: async (user, ctx) => {
            if (user && (!ctx || touchingMembership.has(ctx)))
              await onUserStandingChanged(user.id);
          },
        },
        delete: {
          after: async (user) => {
            onUserDeleted(user.id);
            await onUserStandingChanged(user.id);
            await dropAgentCredentials(user.id);
          },
        },
      },
    },
    hooks: {
      // A key outlives the session that made it, a screen approved by QR
      // gets a session of its own, new and so fresh, and an AI app let in
      // keeps refreshing its tokens. So only a session signed in within a
      // day (freshAge, fresh-session.ts) does any of them: an
      // old cookie someone stole doesn't, nor does a session kept alive for
      // weeks. Before hooks all get the request as it came, before bearer()
      // turns a token into the cookie, so the session is read through
      // auth.api, which runs bearer() first, and left where the middleware
      // and the endpoint look for it.
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.headers) return;
        if (FRESH_SESSION_PATHS.includes(ctx.path)) {
          ctx.context.session = await auth.api.getSession({
            headers: ctx.headers,
            query: { disableRefresh: true },
          });
          await freshSessionMiddleware(ctx);
        }
        // a user with a password gives it to delete the account, whatever
        // the age of the session (Better Auth asks for it only to skip
        // freshness)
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
        if (userId) await dropAgentCredentials(userId);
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
      // for MCP clients. The plugin's limit only resets after a quiet
      // window, so a steadily working agent gets locked out; MCP routes
      // throttle per user instead
      // a key's last use is written after the answer, not before it.
      // Keys expire; clients can't pick their own expiry, since
      // /api-key/update with expiresIn: null would make a key permanent
      apiKey({
        rateLimit: { enabled: false },
        deferUpdates: true,
        keyExpiration: {
          defaultExpiresIn: API_KEY_LIFETIME_SECONDS,
          disableCustomExpiresTime: true,
        },
      }),
      // signs OAuth access tokens, its keys at /api/auth/jwks; no JWT in a
      // session's headers either (Better Auth's MCP docs)
      jwt({ disableSettingJwtHeader: true }),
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
