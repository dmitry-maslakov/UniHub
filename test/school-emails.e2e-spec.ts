import type { INestApplication } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ALL_GROUP, GroupsOfUserQuery } from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';

// A school email added, verified by the code mailed to it and removed,
// through the routes, postgres and the epoch: the user is in the group of
// its domain from the next call on, and out again. The rules (codes, tries,
// who may add what) are checked on fakes (emails.spec, email.handlers.spec);
// here the repository's own version of the rule (members) must agree.

describe('school emails', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, makeAdmin, userId } = accounts(() => app, mails);
  const as = (cookie: string) => ({
    get: (path: string) => http().get(path).set('cookie', cookie),
    post: (path: string, body: object) =>
      http().post(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    delete: (path: string) =>
      http().delete(path).set('origin', ORIGIN).set('cookie', cookie),
  });
  const groupsOf = (id: string) =>
    app.get(QueryBus).execute(new GroupsOfUserQuery(id));
  const codeTo = async (to: string) => {
    const mail = await vi.waitFor(() => {
      const found = mails.findLast((m) => m.to === to);
      expect(found).toBeDefined();
      return found!;
    });
    return /\b\d{6}\b/.exec(mail.text)![0];
  };

  let admin: ReturnType<typeof as>;
  let bo: ReturnType<typeof as>;
  let boId: string;
  let groupId: string;

  beforeAll(async () => {
    app = await bootApp({ mails });
    admin = as(await signUp('admin@emails.test'));
    await makeAdmin('admin@emails.test');
    bo = as(await signUp('bo@gmail.emails.test'));
    boId = await userId('bo@gmail.emails.test');
    await signUp('ana@school.emails.test');
    groupId = (
      (
        await admin
          .post('/api/admin/groups', {
            slug: 'school',
            name: 'School',
            emailDomains: ['school.emails.test'],
          })
          .expect(201)
      ).body as { id: string }
    ).id;
  });

  afterAll(() => app.close());

  it('puts the user in the group of a verified one, and out once removed', async () => {
    expect(await groupsOf(boId)).toEqual([ALL_GROUP]);
    await bo
      .get('/api/me/groups')
      .expect(200)
      .expect(({ body }) =>
        expect(body).toContainEqual({
          id: groupId,
          name: 'School',
          emailDomains: ['school.emails.test'],
          member: false,
        }),
      );

    await bo
      .post('/api/me/emails', { email: 'Bo@School.emails.test' })
      .expect(201)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          email: 'bo@school.emails.test',
          verifiedAt: null,
        }),
      );
    // waiting for its code, it counts for nothing
    expect(await groupsOf(boId)).toEqual([ALL_GROUP]);

    await bo
      .post('/api/me/emails/verify', {
        email: 'bo@school.emails.test',
        code: await codeTo('bo@school.emails.test'),
      })
      .expect(200);
    expect(await groupsOf(boId)).toEqual([ALL_GROUP, groupId]);
    await admin
      .get(`/api/admin/groups/${groupId}/members`)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toContainEqual(
          expect.objectContaining({ userId: boId, source: 'rule' }),
        ),
      );
    await bo
      .get('/api/me/emails')
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual([
          expect.objectContaining({
            email: 'bo@school.emails.test',
            verifiedAt: expect.any(String),
            codeExpiresAt: null,
          }),
        ]),
      );

    await bo.delete('/api/me/emails/bo@school.emails.test').expect(204);
    expect(await groupsOf(boId)).toEqual([ALL_GROUP]);
    await bo.get('/api/me/emails').expect(200).expect([]);
  });

  it("refuses another's address, and a code that isn't one", async () => {
    await bo
      .post('/api/me/emails', { email: 'ana@school.emails.test' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('EMAIL_TAKEN'));
    await bo
      .post('/api/me/emails', { email: 'bo@gmail.emails.test' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('EMAIL_IS_PRIMARY'));
    await bo.post('/api/me/emails', { email: 'not an email' }).expect(400);
    await bo
      .post('/api/me/emails/verify', {
        email: 'nobody@school.emails.test',
        code: '123456',
      })
      .expect(404);
    await http().get('/api/me/emails').expect(401);
  });
});
