import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { accounts, CLIENT_ID, ISSUER, ORIGIN, RESOURCE } from './accounts.js';
import { bootApp } from './app.js';

// An AI app connecting by OAuth, as claude.ai or ChatGPT does, through the
// API alone (the pages are the web app's): discovery, its metadata document
// fetched (CIMD), sign-in and consent with the signed query, the code
// exchanged for tokens, and /api/mcp with them. What Better Auth checks of
// a request (PKCE, the signed query, refresh rotation) is its own; this
// checks the hub's settings and wiring. The app listens: the hub fetches its
// own keys over loopback.

const REDIRECT_URI = 'https://agent.example/oauth/callback';

// the app's metadata document, at a made-up host the fake transport serves
const fetched: string[] = [];
const clientMetadata = async (input: RequestInfo | URL) => {
  const url = new Request(input).url;
  fetched.push(url);
  if (url !== CLIENT_ID) return new Response(null, { status: 404 });
  return Response.json(
    {
      client_id: CLIENT_ID,
      client_name: 'Agent',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    { headers: { 'cache-control': 'max-age=3600' } },
  );
};

const base64url = (bytes: Buffer) => bytes.toString('base64url');
const claimsOf = (jwt: string) =>
  JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as {
    [claim: string]: unknown;
  };

describe('OAuth for MCP clients', { timeout: 20_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const {
    http,
    post,
    linkTo,
    signUp,
    signIn,
    userId,
    makeAdmin,
    ban,
    accessToken,
  } = accounts(() => app, mails);
  const password = 'correct horse 1';

  // one JSON-RPC call to /api/mcp
  const rpc = (headers: Record<string, string>) =>
    http()
      .post('/api/mcp')
      .set('accept', 'application/json, text/event-stream')
      .set(headers)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

  const tokenRequest = (form: Record<string, string>) =>
    http()
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ client_id: CLIENT_ID, resource: RESOURCE, ...form });

  // An app's authorize request, and the user signing in for it: where the
  // hub sends them next (the consent, or back to the app)
  async function authorize(email: string, secret: string, verifier: string) {
    const authorized = await http()
      .get('/api/auth/oauth2/authorize')
      .query({
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        scope: 'courses:read offline_access',
        state: 'st4te',
        code_challenge: base64url(
          createHash('sha256').update(verifier).digest(),
        ),
        code_challenge_method: 'S256',
        resource: RESOURCE,
      })
      .expect(302);
    // to the web app's sign-in, with the signed query
    const login = new URL(authorized.headers.location, ORIGIN);
    expect(login.pathname).toBe('/sign-in');

    const signedIn = await post('/sign-in/email', {
      email,
      password: secret,
      oauth_query: login.search.slice(1),
    }).expect(200);
    const cookie = (signedIn.headers['set-cookie'] as unknown as string[]).join(
      '; ',
    );
    return { cookie, next: new URL(signedIn.body.url, ORIGIN) };
  }

  // The whole way an app goes, from the authorize request to its tokens:
  // the consent asked for the first time only, Better Auth remembering it
  // per app and user. `asked` says whether it was.
  async function connect(email: string, secret = password) {
    const verifier = base64url(randomBytes(32));
    const { cookie, next: first } = await authorize(email, secret, verifier);
    let next = first;
    const asked = next.pathname === '/consent';
    if (asked)
      next = new URL(
        (
          await post(
            '/oauth2/consent',
            { accept: true, oauth_query: next.search.slice(1) },
            cookie,
          ).expect(200)
        ).body.url,
      );
    expect(next.origin + next.pathname).toBe(REDIRECT_URI);
    expect(next.searchParams.get('state')).toBe('st4te');
    expect(next.searchParams.get('iss')).toBe(ISSUER);

    const tokens = await tokenRequest({
      grant_type: 'authorization_code',
      code: next.searchParams.get('code')!,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }).expect(200);
    return { ...tokens.body, cookie, asked } as {
      access_token: string;
      refresh_token: string;
      scope: string;
      cookie: string;
      asked: boolean;
    };
  }

  // a JWT the hub signs as it does access tokens, with other claims
  const signed = (claims: Record<string, unknown>) =>
    accessToken('ana@oauth.test', claims);

  beforeAll(async () => {
    app = await bootApp({ mails, clientMetadata });
    await app.listen(0);
    await signUp('ana@oauth.test', password);
  });

  afterAll(() => app.close());

  it('serves the discovery documents at the root, where clients look', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource/api/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const { body, headers } = await http().get(path).expect(200);
      // offline_access too, so an app that asks for what the resource names
      // gets a refresh token
      expect(body).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        bearer_methods_supported: ['header'],
        scopes_supported: ['courses:read', 'offline_access'],
      });
      expect(headers['cache-control']).toContain('max-age=');
    }

    const { body } = await http()
      .get('/.well-known/oauth-authorization-server/api/auth')
      .expect(200);
    expect(body).toMatchObject({
      issuer: ISSUER,
      client_id_metadata_document_supported: true,
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: ['courses:read', 'offline_access'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
    });
    expect(body.token_endpoint_auth_methods_supported).toContain('none');
    // no dynamic registration
    expect(body.registration_endpoint).toBeUndefined();
    // under the api prefix, nothing
    await http().get('/api/.well-known/oauth-protected-resource').expect(404);
  });

  it('lets an app in by its metadata document, for /api/mcp alone', async () => {
    const tokens = await connect('ana@oauth.test');
    expect(tokens.asked).toBe(true);
    expect(fetched).toContain(CLIENT_ID);
    expect(tokens.scope).toBe('courses:read offline_access');
    expect(tokens.refresh_token).toEqual(expect.any(String));
    const claims = claimsOf(tokens.access_token);
    expect(claims).toMatchObject({ iss: ISSUER, azp: CLIENT_ID });
    expect([claims.aud].flat()).toContain(RESOURCE);

    await rpc({ authorization: `Bearer ${tokens.access_token}` }).expect(200);
    // asked once
    expect((await connect('ana@oauth.test')).asked).toBe(false);
  });

  it('challenges a call without a credential to sign in', async () => {
    for (const headers of [
      {} as Record<string, string>,
      { authorization: 'Bearer not.a.token' },
      // as API keys were sent, before there were none
      { authorization: 'Bearer uh_4fQkeyWithoutDots' },
      {
        authorization: `Bearer ${await signed({ aud: `${ORIGIN}/api/other` })}`,
      },
    ]) {
      const res = await rpc(headers).expect(401);
      expect(res.headers['www-authenticate']).toBe(
        `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp", scope="courses:read offline_access"`,
      );
      expect(res.body).toMatchObject({
        jsonrpc: '2.0',
        error: { code: -32000 },
        id: null,
      });
    }
  });

  it('asks for the scope a token lacks', async () => {
    const res = await rpc({
      authorization: `Bearer ${await signed({ scope: 'offline_access' })}`,
    }).expect(403);
    expect(res.headers['www-authenticate']).toContain(
      'error="insufficient_scope", scope="courses:read"',
    );
  });

  it("stops a banned user's token", async () => {
    const { access_token } = await connect('ana@oauth.test');
    await ban('ana@oauth.test');
    await rpc({ authorization: `Bearer ${access_token}` }).expect(401);
    await ban('ana@oauth.test', false);
  });

  it("ends an app's refresh tokens and consent, and the passkeys, with a new password, however it's set", async () => {
    const prisma = app.get(PrismaService);
    const where = { user: { email: 'ana@oauth.test' } };
    const held = async () => [
      await prisma.oauthRefreshToken.count({ where }),
      await prisma.oauthConsent.count({ where }),
      await prisma.passkey.count({ where }),
    ];
    // as a stolen session might have added one (the ceremony is the plugin's)
    const addPasskey = async () =>
      prisma.passkey.create({
        data: {
          id: randomUUID(),
          userId: await userId('ana@oauth.test'),
          publicKey: 'key',
          credentialID: randomUUID(),
          counter: 0,
          deviceType: 'singleDevice',
          backedUp: false,
        },
      });
    const other = 'battery staple 2';

    // changed by the user, once a failed change has left them alone
    const { refresh_token, cookie } = await connect('ana@oauth.test');
    await addPasskey();
    await post(
      '/change-password',
      { currentPassword: 'wrong', newPassword: 'anything else 3' },
      cookie,
    ).expect(400);
    expect(await held()).not.toContain(0);
    await post(
      '/change-password',
      { currentPassword: password, newPassword: other },
      cookie,
    ).expect(200);
    const refused = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token,
    }).expect(400);
    expect(refused.body.error).toBe('invalid_grant');
    expect(await held()).toEqual([0, 0, 0]);

    // reset by mail; let in again, the user asked again
    expect((await connect('ana@oauth.test', other)).asked).toBe(true);
    await addPasskey();
    await post('/request-password-reset', {
      email: 'ana@oauth.test',
      redirectTo: '/reset',
    }).expect(200);
    const link = await linkTo('ana@oauth.test');
    await post('/reset-password', {
      token: link.pathname.split('/').at(-1)!,
      newPassword: password,
    }).expect(200);
    expect(await held()).toEqual([0, 0, 0]);

    // set by an admin
    await connect('ana@oauth.test');
    await addPasskey();
    await signUp('admin@oauth.test', password);
    await makeAdmin('admin@oauth.test');
    await post(
      '/admin/set-user-password',
      { userId: await userId('ana@oauth.test'), newPassword: password },
      await signIn('admin@oauth.test', password),
    ).expect(200);
    expect(await held()).toEqual([0, 0, 0]);
  });

  it('lets an app in from a session signed in long ago', async () => {
    await signUp('cy@oauth.test', password);
    const { cookie, next } = await authorize(
      'cy@oauth.test',
      password,
      base64url(randomBytes(32)),
    );
    expect(next.pathname).toBe('/consent');
    await app.get(PrismaService).session.updateMany({
      where: { userId: await userId('cy@oauth.test') },
      data: { createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) },
    });
    const accepted = await post(
      '/oauth2/consent',
      { accept: true, oauth_query: next.search.slice(1) },
      cookie,
    ).expect(200);
    const redirect = new URL(accepted.body.url as string);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT_URI);
    expect(redirect.searchParams.get('code')).toBeTruthy();
  });

  it("ends an app's refresh tokens when the user revokes its consent", async () => {
    const { refresh_token, cookie } = await connect('ana@oauth.test');
    const prisma = app.get(PrismaService);
    const consent = await prisma.oauthConsent.findFirstOrThrow({
      where: { user: { email: 'ana@oauth.test' } },
    });
    const held = () =>
      prisma.oauthRefreshToken.count({
        where: { user: { email: 'ana@oauth.test' } },
      });
    const before = await held();
    // another user's consent is not theirs to revoke
    await signUp('bo@oauth.test', password);
    await post(
      '/oauth2/delete-consent',
      { id: consent.id },
      await signIn('bo@oauth.test', password),
    );
    expect(await held()).toBe(before);

    await post('/oauth2/delete-consent', { id: consent.id }, cookie).expect(
      200,
    );
    const refused = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token,
    }).expect(400);
    expect(refused.body.error).toBe('invalid_grant');
    expect(await held()).toBe(0);
  });

  it('makes no client through the API, nor by dynamic registration', async () => {
    const cookie = await signIn('ana@oauth.test', password);
    const client = { redirect_uris: [REDIRECT_URI], client_name: 'Mine' };
    await post('/oauth2/create-client', client, cookie).expect(401);
    await post('/oauth2/register', client, cookie).expect(403);
    expect(
      await app.get(PrismaService).oauthClient.count({
        where: { name: 'Mine' },
      }),
    ).toBe(0);
  });

  it('takes an access token on MCP alone, and no session there', async () => {
    const { access_token } = await connect('ana@oauth.test');
    await http()
      .get('/api/courses')
      .set('authorization', `Bearer ${access_token}`)
      .expect(401);
    const signedIn = await post('/sign-in/email', {
      email: 'ana@oauth.test',
      password,
    }).expect(200);
    const session = signedIn.headers['set-auth-token'] as string;
    await http()
      .get('/api/courses')
      .set('authorization', `Bearer ${session}`)
      .expect(200);
    await rpc({ authorization: `Bearer ${session}` }).expect(401);
  });

  it("turns away another site's page", async () => {
    const res = await rpc({ origin: 'https://evil.example' }).expect(403);
    expect(res.body).toMatchObject({ jsonrpc: '2.0', id: null });
    // the hub's own pages may
    await rpc({ origin: ORIGIN }).expect(401);
  });
});
