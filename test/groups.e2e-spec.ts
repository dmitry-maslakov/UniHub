import type { INestApplication } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ALL_GROUP, GroupsOfUserQuery } from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';

// The admin routes of groups, and that a change of who is in one counts on
// the very next call, read from postgres. What the rule and
// the commands decide is checked on fakes (groups.spec, group.handlers.spec);
// here the repository's own version of the rule (members) must agree.

describe('groups', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, post, signUp, makeAdmin, userId } = accounts(() => app, mails);
  const as = (cookie: string) => ({
    get: (path: string) => http().get(path).set('cookie', cookie),
    post: (path: string, body: object) =>
      http().post(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    patch: (path: string, body: object) =>
      http().patch(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    put: (path: string) =>
      http().put(path).set('origin', ORIGIN).set('cookie', cookie),
    delete: (path: string) =>
      http().delete(path).set('origin', ORIGIN).set('cookie', cookie),
  });
  const groupsOf = (id: string) =>
    app.get(QueryBus).execute(new GroupsOfUserQuery(id));

  let admin: ReturnType<typeof as>;
  let student: ReturnType<typeof as>;
  let anaId: string;
  let adminCookie: string;

  beforeAll(async () => {
    app = await bootApp({ mails });
    student = as(await signUp('ana@student.groups.test'));
    adminCookie = await signUp('admin@groups.test');
    admin = as(adminCookie);
    await makeAdmin('admin@groups.test');
    anaId = await userId('ana@student.groups.test');
  });

  afterAll(() => app.close());

  it('lets only admins in', async () => {
    await student.get('/api/admin/groups').expect(403);
    await student
      .post('/api/admin/groups', { slug: 'x', name: 'X' })
      .expect(403);
    await admin.get('/api/admin/groups').expect(200);
  });

  it('makes, changes and deletes a group, refusing what the domain refuses', async () => {
    const created = await admin
      .post('/api/admin/groups', {
        slug: 'crud',
        name: 'Crud',
        emailDomains: ['@CRUD.test'],
      })
      .expect(201);
    const id = (created.body as { id: string }).id;

    const listed = await admin.get('/api/admin/groups').expect(200);
    expect(listed.body).toContainEqual({
      id,
      slug: 'crud',
      name: 'Crud',
      emailDomains: ['crud.test'],
    });

    await admin
      .post('/api/admin/groups', { slug: 'crud', name: 'Again' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('GROUP_SLUG_TAKEN'));
    await admin
      .post('/api/admin/groups', { slug: 'all', name: 'Everyone' })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('GROUP_RESERVED'));
    await admin
      .post('/api/admin/groups', {
        slug: 'bad',
        name: 'B',
        emailDomains: ['com'],
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('INVALID_EMAIL_DOMAIN'));
    await admin
      .post('/api/admin/groups', { slug: 'Not A Slug', name: 'B' })
      .expect(400);

    await admin
      .patch(`/api/admin/groups/${id}`, { name: 'Renamed' })
      .expect(204);
    await admin.patch(`/api/admin/groups/${id}`, {}).expect(400);
    await admin
      .patch('/api/admin/groups/nope', { name: 'Renamed' })
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('GROUP_NOT_FOUND'));

    await admin.delete(`/api/admin/groups/${id}`).expect(204);
    await admin.delete(`/api/admin/groups/${id}`).expect(404);
  });

  it('counts a member put in or taken out from the very next call', async () => {
    const { id } = (
      await admin
        .post('/api/admin/groups', { slug: 'manual', name: 'Manual' })
        .expect(201)
    ).body as { id: string };
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP]);

    await admin.put(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP, id]);

    const members = await admin
      .get(`/api/admin/groups/${id}/members`)
      .expect(200);
    expect(members.body).toEqual([
      expect.objectContaining({ userId: anaId, source: 'manual' }),
    ]);

    await admin.put(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    await admin.delete(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP]);

    await admin.put(`/api/admin/groups/${id}/members/nobody`).expect(404);
    await admin.put(`/api/admin/groups/nope/members/${anaId}`).expect(404);
  });

  it('lists who the rule takes: verified, on the domain exactly', async () => {
    // verified, on the domain; verified, on a subdomain of it; not verified
    await signUp('bo@rule.test');
    await signUp('cy@sub.rule.test');
    await post('/sign-up/email', {
      email: 'di@rule.test',
      password: 'correct horse 1',
      name: 'Di',
    }).expect(200);

    const { id } = (
      await admin
        .post('/api/admin/groups', {
          slug: 'rule',
          name: 'Rule',
          emailDomains: ['rule.test'],
        })
        .expect(201)
    ).body as { id: string };

    const boId = await userId('bo@rule.test');
    const members = await admin
      .get(`/api/admin/groups/${id}/members`)
      .expect(200);
    expect(members.body).toEqual([
      expect.objectContaining({
        userId: boId,
        email: 'bo@rule.test',
        source: 'rule',
      }),
    ]);
    expect(await groupsOf(boId)).toEqual([ALL_GROUP, id]);
    expect(await groupsOf(await userId('di@rule.test'))).toEqual([ALL_GROUP]);
    expect(await groupsOf(await userId('cy@sub.rule.test'))).toEqual([
      ALL_GROUP,
    ]);

    // a new domain on the rule counts at once
    await admin
      .patch(`/api/admin/groups/${id}`, { emailDomains: ['sub.rule.test'] })
      .expect(204);
    expect(await groupsOf(boId)).toEqual([ALL_GROUP]);
    expect(await groupsOf(await userId('cy@sub.rule.test'))).toEqual([
      ALL_GROUP,
      id,
    ]);
  });

  it('counts a ban or its lifting, through Better Auth, from the very next call', async () => {
    const id = await userId('bo@rule.test');
    const { id: group } = (
      await admin
        .post('/api/admin/groups', { slug: 'banned', name: 'Banned' })
        .expect(201)
    ).body as { id: string };
    await admin.put(`/api/admin/groups/${group}/members/${id}`).expect(204);
    expect(await groupsOf(id)).toEqual([ALL_GROUP, group]);

    await post('/admin/ban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf(id)).toEqual([]);
    await post('/admin/unban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf(id)).toEqual([ALL_GROUP, group]);
  });
});
