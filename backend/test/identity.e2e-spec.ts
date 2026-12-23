import type { INestApplication } from '@nestjs/common';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';

// Better Auth as the hub sets it up (its own cases, like a device code's
// expiry, are its tests' to check). Who reads what is checked on fakes (Reader, the handlers).

describe('identity', { timeout: 20_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, post, linkTo, signIn, signUp, userId, makeAdmin } = accounts(
    () => app,
    mails,
  );

  beforeAll(async () => {
    app = await bootApp({ mails });
  });

  afterAll(() => app.close());

  it('signs up with email and password once the email is confirmed', async () => {
    await post('/sign-up/email', {
      email: 'ana@uni.test',
      password: 'correct horse 1',
      name: 'Ana',
    }).expect(200);
    await post('/sign-in/email', {
      email: 'ana@uni.test',
      password: 'correct horse 1',
    }).expect(403);

    const link = await linkTo('ana@uni.test');
    await http()
      .get(link.pathname + link.search)
      .expect(302);

    const cookie = await signIn('ana@uni.test', 'correct horse 1');
    const session = await http()
      .get('/api/auth/get-session')
      .set('cookie', cookie)
      .expect(200);
    expect(session.body.user).toMatchObject({
      email: 'ana@uni.test',
      emailVerified: true,
    });
  });

  it('resets a forgotten password by mail, signing out everywhere', async () => {
    const before = await signUp('bo@uni.test');
    await post('/request-password-reset', {
      email: 'bo@uni.test',
      redirectTo: '/reset',
    }).expect(200);

    const link = await linkTo('bo@uni.test');
    const token = link.pathname.split('/').at(-1)!;
    await post('/reset-password', {
      token,
      newPassword: 'battery staple 2',
    }).expect(200);

    await signIn('bo@uni.test', 'battery staple 2');
    const old = await http()
      .get('/api/auth/get-session')
      .set('cookie', before)
      .expect(200);
    expect(old.body).toBeNull();
  });

  it('refuses links to other sites and requests from them', async () => {
    const cookie = await signUp('ga@uni.test');
    await post('/request-password-reset', {
      email: 'ga@uni.test',
      redirectTo: 'https://evil.test/steal',
    }).expect(403);
    await http()
      .post('/api/auth/update-user')
      .set('origin', 'https://evil.test')
      .set('cookie', cookie)
      .send({ name: 'x' })
      .expect(403);
  });

  it('signs a new screen in by QR, approved from a signed-in phone', async () => {
    const phone = await signUp('cy@uni.test');
    const code = await post('/device/code', { client_id: 'unihub-web' }).expect(
      200,
    );
    const { device_code, user_code, verification_uri } = code.body as Record<
      string,
      string
    >;
    // the web app's approve page
    expect(new URL(verification_uri).pathname).toBe('/device');

    await http()
      .get('/api/auth/device')
      .query({ user_code })
      .set('cookie', phone)
      .expect(200);
    await post('/device/approve', { userCode: user_code }, phone).expect(200);

    const token = await post('/device/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code,
      client_id: 'unihub-web',
    }).expect(200);
    const session = await http()
      .get('/api/auth/get-session')
      .set('authorization', `Bearer ${token.body.access_token}`)
      .expect(200);
    expect(session.body.user.email).toBe('cy@uni.test');

    await post('/device/code', { client_id: 'someone-else' }).expect(400);
  });

  it('signs a user out everywhere when an admin sets their password', async () => {
    const cookie = await signUp('sp@uni.test');
    const signedIn = await post('/sign-in/email', {
      email: 'sp@uni.test',
      password: 'correct horse 1',
    }).expect(200);
    const authorization = `Bearer ${signedIn.body.token}`;
    const reads = async () => [
      (await http().get('/api/courses').set('cookie', cookie)).status,
      (await http().get('/api/courses').set({ authorization })).status,
    ];
    expect(await reads()).toEqual([200, 200]);
    // a screen approved, its session not fetched yet
    const code = await post('/device/code', { client_id: 'unihub-app' }).expect(
      200,
    );
    const { device_code, user_code } = code.body as Record<string, string>;
    await http()
      .get('/api/auth/device')
      .query({ user_code })
      .set('cookie', cookie)
      .expect(200);
    await post('/device/approve', { userCode: user_code }, cookie).expect(200);

    await signUp('sa@uni.test');
    await makeAdmin('sa@uni.test');
    const admin = await signIn('sa@uni.test', 'correct horse 1');
    await post(
      '/admin/set-user-password',
      { userId: await userId('sp@uni.test'), newPassword: 'battery staple 2' },
      admin,
    ).expect(200);

    expect(await reads()).toEqual([401, 401]);
    const screen = await post('/device/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code,
      client_id: 'unihub-app',
    }).expect(400);
    expect(screen.body.error).toBe('invalid_grant');
    // the admin stays signed in
    await http().get('/api/courses').set('cookie', admin).expect(200);
    await signIn('sp@uni.test', 'battery staple 2');
  });

  // a screen asks for a code, a signed-in phone approves it, the screen polls
  const approvedDevice = async (
    clientId: string,
    phone: string,
    query: Record<string, string> = {},
  ) => {
    const code = await post('/device/code', { client_id: clientId }).expect(
      200,
    );
    const { device_code, user_code } = code.body as Record<string, string>;
    await http()
      .get('/api/auth/device')
      .query({ user_code })
      .set('cookie', phone)
      .expect(200);
    await post('/device/approve', { userCode: user_code }, phone).expect(200);
    return http()
      .post('/api/auth/device/token')
      .query(query)
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code,
        client_id: clientId,
      })
      .expect(200);
  };

  const sessionCookieOf = (res: { headers: Record<string, unknown> }) =>
    (res.headers['set-cookie'] as string[]).find((c) =>
      c.includes('session_token='),
    )!;

  it('signs the web app in on the screen that asked, by a cookie, once a phone approves', async () => {
    const phone = await signUp('wa@uni.test');
    const token = await approvedDevice('unihub-web', phone);
    const cookie = (token.headers['set-cookie'] as unknown as string[]).join(
      '; ',
    );
    expect(cookie).toContain('session_token=');
    const session = await http()
      .get('/api/auth/get-session')
      .set('cookie', cookie)
      .expect(200);
    expect(session.body.user.email).toBe('wa@uni.test');
    // remembered: the cookie outlasts the browser
    expect(sessionCookieOf(token)).toMatch(/Max-Age=\d+/);
  });

  it('signs a screen not to be remembered in until the browser closes, for a day at most', async () => {
    const phone = await signUp('wf@uni.test');
    const token = await approvedDevice('unihub-web', phone, {
      remember: 'false',
    });
    expect(sessionCookieOf(token)).not.toMatch(/Max-Age|Expires/);
    // what keeps a later refresh from giving it a Max-Age
    expect(token.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringContaining('dont_remember=')]),
    );
    const cookie = (token.headers['set-cookie'] as unknown as string[]).join(
      '; ',
    );
    const session = await http()
      .get('/api/auth/get-session')
      .set('cookie', cookie)
      .expect(200);
    expect(session.body.user.email).toBe('wf@uni.test');
    const left =
      new Date(session.body.session.expiresAt).getTime() - Date.now();
    expect(left).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(left).toBeGreaterThan(23 * 60 * 60 * 1000);
  });

  it('keeps a session a year, moved on as it is used', async () => {
    const cookie = await signUp('yr@uni.test');
    const year = 365 * 24 * 60 * 60 * 1000;
    const left = async () => {
      const { body } = await http()
        .get('/api/auth/get-session')
        .set('cookie', cookie)
        .expect(200);
      return new Date(body.session.expiresAt).getTime() - Date.now();
    };
    expect(await left()).toBeGreaterThan(year - 60_000);
    // last moved on two days ago: this use moves it on again
    await app.get(PrismaService).session.updateMany({
      where: { userId: await userId('yr@uni.test') },
      data: { expiresAt: new Date(Date.now() + year - 2 * 86_400_000) },
    });
    expect(await left()).toBeGreaterThan(year - 60_000);
  });

  it("gives the hub's app a token and no cookie", async () => {
    const phone = await signUp('na@uni.test');
    const token = await approvedDevice('unihub-app', phone);
    expect(token.headers['set-cookie']).toBeUndefined();
    expect(token.body.access_token).toEqual(expect.any(String));
  });

  it('lets users delete their own account with their password', async () => {
    const cookie = await signUp('gone@uni.test');
    const id = await userId('gone@uni.test');
    const prisma = app.get(PrismaService);
    await prisma.courseSetting.create({
      data: { userId: id, space: 'canvas', key: 'os', mode: 'main' },
    });
    await prisma.coursePlacement.create({
      data: {
        userId: id,
        space: 'canvas',
        key: 'os',
        intoSpace: 'canvas',
        intoKey: 'net',
      },
    });

    const wrong = await post('/delete-user', { password: 'not it' }, cookie);
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('INVALID_PASSWORD');
    await post('/delete-user', { password: 'correct horse 1' }, cookie).expect(
      200,
    );
    expect(await prisma.user.count({ where: { id } })).toBe(0);
    // connections' course settings and placements
    await vi.waitFor(async () => {
      expect(await prisma.courseSetting.count({ where: { userId: id } })).toBe(
        0,
      );
      expect(
        await prisma.coursePlacement.count({ where: { userId: id } }),
      ).toBe(0);
    });
  });

  it('asks a user with a password for it', async () => {
    const cookie = await signUp('keep@uni.test');
    const id = await userId('keep@uni.test');
    const res = await post('/delete-user', {}, cookie);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_REQUIRED');
    expect(await app.get(PrismaService).user.count({ where: { id } })).toBe(1);
  });

  it('deletes an account without a password from a session signed in long ago', async () => {
    const cookie = await signUp('old@uni.test');
    const id = await userId('old@uni.test');
    const prisma = app.get(PrismaService);
    // as one signed up with Google: no password to give
    await prisma.account.deleteMany({
      where: { userId: id, providerId: 'credential' },
    });
    await prisma.session.updateMany({
      where: { userId: id },
      data: { createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    });
    await post('/delete-user', {}, cookie).expect(200);
    expect(await prisma.user.count({ where: { id } })).toBe(0);
  });

  it("approves a screen's sign-in from a session signed in long ago", async () => {
    const cookie = await signUp('di@uni.test');
    // and as the hub's app sends it: the session token as Bearer
    const { headers } = await post('/sign-in/email', {
      email: 'di@uni.test',
      password: 'correct horse 1',
    }).expect(200);
    const token = headers['set-auth-token'] as string;
    await app.get(PrismaService).session.updateMany({
      where: { userId: await userId('di@uni.test') },
      data: { createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) },
    });
    const code = async () => {
      const { user_code } = (
        await post('/device/code', { client_id: 'unihub-web' }).expect(200)
      ).body as Record<string, string>;
      await http()
        .get('/api/auth/device')
        .query({ user_code })
        .set('cookie', cookie)
        .expect(200);
      return user_code;
    };
    await post('/device/approve', { userCode: await code() }, cookie).expect(
      200,
    );
    const userCode = await code();
    await http()
      .post('/api/auth/device/approve')
      .set('origin', ORIGIN)
      .set('authorization', `Bearer ${token}`)
      .send({ userCode })
      .expect(200);
  });

  it('prunes expired device codes when a new one is asked for', async () => {
    const prisma = app.get(PrismaService);
    const { body } = await post('/device/code', { client_id: 'unihub-web' });
    await prisma.deviceCode.updateMany({
      where: { deviceCode: body.device_code },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await post('/device/code', { client_id: 'unihub-web' }).expect(200);
    expect(
      await prisma.deviceCode.count({
        where: { deviceCode: body.device_code },
      }),
    ).toBe(0);
  });

  it('says whether Google sign-in is on, to anyone', async () => {
    await http()
      .get('/api/sign-in-methods')
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ google: false }));
  });

  it("takes only JSON on the hub's routes, which no form elsewhere can send", async () => {
    await signUp('fa@uni.test');
    const cookie = await signIn('fa@uni.test', 'correct horse 1');
    const configure = () =>
      http()
        .post('/api/me/connections/configure')
        .set('origin', ORIGIN)
        .set('cookie', cookie);

    await configure().type('form').send('connector=none&kind=none').expect(400);
    // read, as JSON: there's no such connector
    await configure()
      .send({ connector: 'none', kind: 'none', answers: {} })
      .expect(404);
  });
});
