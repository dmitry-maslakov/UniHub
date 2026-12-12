import type { INestApplication } from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import request from 'supertest';
import { ADMIN_ROLE } from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import type { Auth } from '../src/identity/infrastructure/better-auth.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';

export const ORIGIN = 'http://localhost:3000';
export const ISSUER = `${ORIGIN}/api/auth`;
export const RESOURCE = `${ORIGIN}/api/mcp`;
export const CLIENT_ID = 'https://agent.example/oauth/client.json';

// Signs people up the way a browser would, reading their mail from `mails`
// (the test's stand-in for the Mailer); what only an admin could do to a
// user (a role, a ban) is set in the database.
export function accounts(app: () => INestApplication, mails: Mail[]) {
  const http = () => request(app().getHttpServer());
  const post = (path: string, body: object, cookie = '') =>
    http()
      .post(`/api/auth${path}`)
      .set('origin', ORIGIN)
      .set('cookie', cookie)
      .send(body);
  // the link in the last mail to someone
  const linkTo = async (to: string) => {
    const mail = await vi.waitFor(() => {
      const found = mails.findLast((m) => m.to === to);
      expect(found).toBeDefined();
      return found!;
    });
    return new URL(/https?:\/\/\S+/.exec(mail.text)![0]);
  };
  // a session cookie
  const signIn = async (email: string, password: string) => {
    const res = await post('/sign-in/email', { email, password }).expect(200);
    return (res.headers['set-cookie'] as unknown as string[]).join('; ');
  };
  const signUp = async (email: string, password = 'correct horse 1') => {
    await post('/sign-up/email', { email, password, name: 'Student' }).expect(
      200,
    );
    const link = await linkTo(email);
    await http()
      .get(link.pathname + link.search)
      .expect(302);
    return signIn(email, password);
  };
  const users = () => app().get(PrismaService).user;
  const userId = async (email: string) =>
    (await users().findUniqueOrThrow({ where: { email } })).id;
  const makeAdmin = (email: string) =>
    users().update({ where: { email }, data: { role: ADMIN_ROLE } });
  // banned for good, or no more
  const ban = (email: string, banned = true) =>
    users().update({ where: { email }, data: { banned } });
  // An OAuth access token for /api/mcp, as the hub signs those it issues an
  // AI app (oauth.e2e-spec.ts goes the whole way to one), `claims` changing
  // it. The app has to listen: the hub fetches its own keys over loopback.
  const accessToken = async (
    email: string,
    claims: Record<string, unknown> = {},
  ) => {
    const { token } = await app()
      .get<AuthService<Auth>>(AuthService)
      .api.signJWT({
        body: {
          payload: {
            iss: ISSUER,
            aud: RESOURCE,
            azp: CLIENT_ID,
            sub: await userId(email),
            scope: 'courses:read',
            ...claims,
          },
        },
      });
    return token;
  };
  // the Authorization an AI app sends /api/mcp with
  const agent = async (email: string) => ({
    authorization: `Bearer ${await accessToken(email)}`,
  });
  return {
    http,
    post,
    linkTo,
    signIn,
    signUp,
    userId,
    makeAdmin,
    ban,
    accessToken,
    agent,
  };
}
