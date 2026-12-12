import type { INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ALL_GROUP,
  CreateGroupCommand,
  GroupsOfUserQuery,
  UpdateGroupCommand,
} from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';

// Groups on postgres: made and changed as the seed does (its commands),
// listed and given manual members by admins, and a change of who is in one
// counted on the very next call. The rule itself is groups.spec's.

describe('groups', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, post, signUp, makeAdmin, userId } = accounts(() => app, mails);
  const as = (cookie: string) => ({
    get: (path: string) => http().get(path).set('cookie', cookie),
    put: (path: string) =>
      http().put(path).set('origin', ORIGIN).set('cookie', cookie),
    delete: (path: string) =>
      http().delete(path).set('origin', ORIGIN).set('cookie', cookie),
  });
  const groupsOf = (id: string) =>
    app.get(QueryBus).execute(new GroupsOfUserQuery(id));
  const create = (slug: string, emailDomains: string[] = []) =>
    app
      .get(CommandBus)
      .execute(new CreateGroupCommand({ slug, name: slug, emailDomains }));
  const update = (id: string, emailDomains: string[]) =>
    app.get(CommandBus).execute(new UpdateGroupCommand(id, { emailDomains }));

  let admin: ReturnType<typeof as>;
  let anaId: string;
  let adminCookie: string;

  beforeAll(async () => {
    app = await bootApp({ mails });
    adminCookie = await signUp('admin@groups.test');
    admin = as(adminCookie);
    await makeAdmin('admin@groups.test');
    await signUp('ana@student.groups.test');
    anaId = await userId('ana@student.groups.test');
  });

  afterAll(() => app.close());

  it('lists them to admins alone, refusing what the domain refuses', async () => {
    const { id } = await create('crud', ['@CRUD.test']);
    const eve = as(await signUp('eve@groups.test'));
    const eveId = await userId('eve@groups.test');
    await eve.get('/api/admin/groups').expect(403);
    await eve.put(`/api/admin/groups/${id}/members/${eveId}`).expect(403);
    await eve.delete(`/api/admin/groups/${id}/members/${eveId}`).expect(403);
    expect(await groupsOf(eveId)).toEqual([ALL_GROUP]);
    const listed = await admin.get('/api/admin/groups').expect(200);
    expect(listed.body).toContainEqual({
      id,
      slug: 'crud',
      name: 'crud',
      emailDomains: ['crud.test'],
    });

    await expect(create('crud')).rejects.toMatchObject({
      reason: 'GROUP_SLUG_TAKEN',
    });
    await expect(create(ALL_GROUP)).rejects.toMatchObject({
      reason: 'GROUP_RESERVED',
    });
    await expect(create('bad', ['com'])).rejects.toMatchObject({
      reason: 'INVALID_EMAIL_DOMAIN',
    });
    await expect(update('nope', [])).rejects.toMatchObject({
      reason: 'GROUP_NOT_FOUND',
    });
  });

  it('counts a member put in or taken out from the very next call', async () => {
    const { id } = await create('manual');
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP]);

    await admin.put(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    await admin.put(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP, id]);

    await admin.delete(`/api/admin/groups/${id}/members/${anaId}`).expect(204);
    expect(await groupsOf(anaId)).toEqual([ALL_GROUP]);

    await admin.put(`/api/admin/groups/${id}/members/nobody`).expect(404);
    await admin.put(`/api/admin/groups/nope/members/${anaId}`).expect(404);
  });

  it('takes by the rule a verified email on the domain exactly, a change of it at once', async () => {
    // verified, on the domain; verified, on a subdomain of it; not verified
    await signUp('bo@rule.test');
    await signUp('cy@sub.rule.test');
    await post('/sign-up/email', {
      email: 'di@rule.test',
      password: 'correct horse 1',
      name: 'Di',
    }).expect(200);
    const { id } = await create('rule', ['rule.test']);

    const boId = await userId('bo@rule.test');
    const cyId = await userId('cy@sub.rule.test');
    expect(await groupsOf(boId)).toEqual([ALL_GROUP, id]);
    expect(await groupsOf(await userId('di@rule.test'))).toEqual([ALL_GROUP]);
    expect(await groupsOf(cyId)).toEqual([ALL_GROUP]);

    await update(id, ['sub.rule.test']);
    expect(await groupsOf(boId)).toEqual([ALL_GROUP]);
    expect(await groupsOf(cyId)).toEqual([ALL_GROUP, id]);
  });

  it('counts a ban or its lifting, through Better Auth, from the very next call', async () => {
    const id = await userId('bo@rule.test');
    const { id: group } = await create('banned');
    await admin.put(`/api/admin/groups/${group}/members/${id}`).expect(204);
    expect(await groupsOf(id)).toEqual([ALL_GROUP, group]);

    await post('/admin/ban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf(id)).toEqual([]);
    await post('/admin/unban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf(id)).toEqual([ALL_GROUP, group]);
  });
});
