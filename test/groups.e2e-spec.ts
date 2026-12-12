import type { INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { topSlug } from '../src/catalog/contracts.js';
import {
  ALL_GROUP,
  CreateGroupCommand,
  GroupsOfUserQuery,
  UpdateGroupCommand,
} from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';
import { noneForEveryone, sources } from './sources.js';

// Groups on postgres, made and changed as the seed does (its commands),
// listed and given manual members by admins, and a group's connection
// reaching its members through access's reads: by the email rule and by
// hand, the group made after they signed up, a change counted on the very
// next call, and nobody else. The rule itself is groups.spec's.

const SPACE = 'groups-test';
const FTN = topSlug(SPACE, 'ftn-course');

describe('groups', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, post, signUp, userId, makeAdmin } = accounts(() => app, mails);
  const as = (cookie: string) => ({
    get: (path: string) => http().get(path).set('cookie', cookie),
    put: (path: string, body?: object) =>
      http().put(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    delete: (path: string) =>
      http().delete(path).set('origin', ORIGIN).set('cookie', cookie),
  });
  const create = (slug: string, emailDomains: string[] = []) =>
    app
      .get(CommandBus)
      .execute(new CreateGroupCommand({ slug, name: slug, emailDomains }));
  const update = (id: string, emailDomains: string[]) =>
    app.get(CommandBus).execute(new UpdateGroupCommand(id, { emailDomains }));
  const groupsOf = async (email: string) =>
    app.get(QueryBus).execute(new GroupsOfUserQuery(await userId(email)));
  const courses = async (cookie: string) =>
    (await as(cookie).get('/api/courses').expect(200)).body.map(
      (c: { slug: string }) => c.slug,
    );

  let admin: ReturnType<typeof as>;
  let adminCookie: string;
  let student: string;
  let outsider: string;
  let groupId: string;

  beforeAll(async () => {
    app = await bootApp({ mails });
    await noneForEveryone(app);
    // everyone there before the group is: verified on its domain, on a
    // subdomain of it, not verified, and elsewhere
    student = await signUp('a@uns.ac.rs');
    await signUp('b@sub.uns.ac.rs');
    await post('/sign-up/email', {
      email: 'c@uns.ac.rs',
      password: 'correct horse 1',
      name: 'C',
    }).expect(200);
    outsider = await signUp('d@gmail.com');
    adminCookie = await signUp('admin@groups.test');
    admin = as(adminCookie);
    await makeAdmin('admin@groups.test');

    groupId = (await create('ftn', ['uns.ac.rs'])).id;
    const src = sources(app, SPACE);
    const connectionId = await src.connection({ type: 'group', id: groupId });
    await src.run(connectionId, [
      { key: 'ftn-course', type: 'course', title: 'FTN course' },
      {
        key: 'ftn-post',
        parent: 'ftn-course',
        type: 'announcement',
        title: 'for FTN',
        text: 'only FTN reads this',
      },
    ]);
  });

  afterAll(() => app.close());

  it('lists them to admins alone, refusing what the domain refuses', async () => {
    const eve = as(outsider);
    const eveId = await userId('d@gmail.com');
    await eve.get('/api/admin/groups').expect(403);
    await eve.put(`/api/admin/groups/${groupId}/members/${eveId}`).expect(403);
    await eve
      .delete(`/api/admin/groups/${groupId}/members/${eveId}`)
      .expect(403);
    expect(
      (await admin.get('/api/admin/groups').expect(200)).body,
    ).toContainEqual({
      id: groupId,
      slug: 'ftn',
      name: 'ftn',
      emailDomains: ['uns.ac.rs'],
    });

    await expect(create('ftn')).rejects.toMatchObject({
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

  it('reaches whom the email rule takes, though the group came after them, and someone who signs up after it', async () => {
    expect(await courses(student)).toContain(FTN);
    const [item] = (
      await as(student).get(`/api/courses/${FTN}/items`).expect(200)
    ).body;
    await as(student).get(`/api/items/${item.id}`).expect(200);
    await as(outsider).get(`/api/items/${item.id}`).expect(404);
    expect(await courses(await signUp('late@uns.ac.rs'))).toContain(FTN);
    // a subdomain, and an email not verified, aren't the domain
    expect(await groupsOf('b@sub.uns.ac.rs')).toEqual([ALL_GROUP]);
    expect(await groupsOf('c@uns.ac.rs')).toEqual([ALL_GROUP]);
  });

  it('reaches no one else, until an admin puts them in, and not after they are taken out', async () => {
    expect(await courses(outsider)).not.toContain(FTN);
    const member = `/api/admin/groups/${groupId}/members/${await userId('d@gmail.com')}`;

    await admin.put(member).expect(204);
    await admin.put(member).expect(204);
    expect(await courses(outsider)).toContain(FTN);

    await admin.delete(member).expect(204);
    expect(await courses(outsider)).not.toContain(FTN);
    await admin.put(`/api/admin/groups/${groupId}/members/nobody`).expect(404);
    await admin
      .put(`/api/admin/groups/nope/members/${await userId('d@gmail.com')}`)
      .expect(404);
  });

  it("keeps a group's course in the background till its member sets it", async () => {
    const member = as(await signUp('modes@uns.ac.rs'));
    const course = async () =>
      (await member.get(`/api/courses/${FTN}`).expect(200)).body as {
        mode: string;
        defaultMode: string;
        modeSet: boolean;
      };

    expect(await course()).toMatchObject({
      mode: 'background',
      defaultMode: 'background',
      modeSet: false,
    });
    await member
      .put(`/api/courses/${FTN}/mode`, { mode: 'search' })
      .expect(204);
    expect(await course()).toMatchObject({ mode: 'search', modeSet: true });
    await member.put(`/api/courses/${FTN}/mode`, { mode: 'off' }).expect(400);
    await member
      .put(`/api/courses/${topSlug(SPACE, 'nope')}/mode`, { mode: 'main' })
      .expect(404);
    await member.delete(`/api/courses/${FTN}/mode`).expect(204);
    expect(await course()).toMatchObject({
      mode: 'background',
      modeSet: false,
    });
  });

  it("reads an item her own connection and her group's both reach once, by her own, and an admin's own too", async () => {
    const src = sources(app, SPACE);
    const own = await src.connection({
      type: 'user',
      id: await userId('a@uns.ac.rs'),
    });
    await src.run(own, [
      { key: 'ftn-course', type: 'course', title: 'FTN (mine)' },
      {
        key: 'ftn-post',
        parent: 'ftn-course',
        type: 'announcement',
        title: 'mine, for FTN',
        text: 'only FTN reads this',
      },
    ]);
    const listed = (await as(student).get('/api/courses').expect(200)).body as {
      slug: string;
      name: string;
    }[];
    expect(listed.filter(({ slug }) => slug === FTN)).toMatchObject([
      { name: 'FTN (mine)' },
    ]);
    expect(
      (await as(student).get(`/api/courses/${FTN}/items`).expect(200)).body.map(
        (i: { title: string }) => i.title,
      ),
    ).toEqual(['mine, for FTN']);

    const adminOwn = await src.connection({
      type: 'user',
      id: await userId('admin@groups.test'),
    });
    await src.run(adminOwn, [
      { key: 'admin-course', type: 'course', title: 'Mine' },
    ]);
    expect(await courses(adminCookie)).toContain(
      topSlug(SPACE, 'admin-course'),
    );
  });

  it('counts a ban or its lifting, through Better Auth, from the very next call', async () => {
    const id = await userId('a@uns.ac.rs');

    await post('/admin/ban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf('a@uns.ac.rs')).toEqual([]);
    // her session goes with the ban, so the group's course with it
    await as(student).get('/api/courses').expect(401);
    await post('/admin/unban-user', { userId: id }, adminCookie).expect(200);
    expect(await groupsOf('a@uns.ac.rs')).toEqual([ALL_GROUP, groupId]);
  });

  it("follows a change of the group's domains at once", async () => {
    await update(groupId, ['sub.uns.ac.rs']);

    expect(await groupsOf('a@uns.ac.rs')).toEqual([ALL_GROUP]);
    expect(await groupsOf('b@sub.uns.ac.rs')).toEqual([ALL_GROUP, groupId]);
  });
});
