import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  AcademicYear,
  CourseName,
  CreateCourseCommand,
  LinkTopItemCommand,
  Slug,
} from '../src/catalog/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';
import { noneForEveryone, sources } from './sources.js';

// A group's connection reaches its members, identity's groups wired through
// access's reads and connections' lists: members by the email rule and by
// hand, the group made after they signed up (as connections:seed makes it in
// production), and nobody else. The rule itself is groups.spec's.

const SPACE = 'group-access-test';

describe('group access', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId, makeAdmin } = accounts(() => app, mails);
  const get = (path: string, cookie: string) =>
    http().get(path).set('cookie', cookie);
  const courses = async (cookie: string) =>
    (await get('/api/courses', cookie).expect(200)).body.map(
      (c: { slug: string }) => c.slug,
    );
  const groupConnections = async (cookie: string) =>
    (await get('/api/me/subscriptions', cookie).expect(200)).body.map(
      (c: { id: string }) => c.id,
    );

  let student: string;
  let outsider: string;
  let admin: string;
  let groupId: string;
  let connectionId: string;

  beforeAll(async () => {
    app = await bootApp({ mails });
    await noneForEveryone(app);
    // everyone there before the group is
    student = await signUp('a@uns.ac.rs');
    outsider = await signUp('b@gmail.com');
    admin = await signUp('admin@group-access.test');
    await makeAdmin('admin@group-access.test');

    const created = await http()
      .post('/api/admin/groups')
      .set('origin', ORIGIN)
      .set('cookie', admin)
      .send({ slug: 'ftn', name: 'FTN', emailDomains: ['uns.ac.rs'] })
      .expect(201);
    groupId = (created.body as { id: string }).id;

    const src = sources(app, SPACE);
    connectionId = await src.connection({ type: 'group', id: groupId });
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
    const commands = app.get(CommandBus);
    await commands.execute(
      new CreateCourseCommand(Slug.parse('ftn-only'), CourseName.parse('FTN')),
    );
    await commands.execute(
      new LinkTopItemCommand(
        Slug.parse('ftn-only'),
        { space: SPACE, key: 'ftn-course' },
        AcademicYear.parse(2026),
      ),
    );
  });

  afterAll(() => app.close());

  it("reaches whom the group's email rule takes, though the group came after them", async () => {
    expect(await courses(student)).toContain('ftn-only');
    expect(await groupConnections(student)).toContain(connectionId);
    const [post] = (
      await get('/api/courses/ftn-only/items', student).expect(200)
    ).body;
    await get(`/api/items/${post.id}`, student).expect(200);
    await get(`/api/items/${post.id}`, outsider).expect(404);
  });

  it('reaches someone who signs up after it, on one of its domains', async () => {
    const late = await signUp('late@uns.ac.rs');
    expect(await courses(late)).toContain('ftn-only');
  });

  it('reaches no one else, until an admin puts them in, and not after they are taken out', async () => {
    expect(await courses(outsider)).not.toContain('ftn-only');
    expect(await groupConnections(outsider)).not.toContain(connectionId);

    const member = `/api/admin/groups/${groupId}/members/${await userId('b@gmail.com')}`;
    await http()
      .put(member)
      .set('origin', ORIGIN)
      .set('cookie', admin)
      .expect(204);
    expect(await courses(outsider)).toContain('ftn-only');
    expect(await groupConnections(outsider)).toContain(connectionId);

    await http()
      .delete(member)
      .set('origin', ORIGIN)
      .set('cookie', admin)
      .expect(204);
    expect(await courses(outsider)).not.toContain('ftn-only');
  });

  it("follows a change of the group's domains at once", async () => {
    await http()
      .patch(`/api/admin/groups/${groupId}`)
      .set('origin', ORIGIN)
      .set('cookie', admin)
      .send({ emailDomains: ['ftn.uns.ac.rs'] })
      .expect(204);
    expect(await courses(student)).not.toContain('ftn-only');
  });
});
