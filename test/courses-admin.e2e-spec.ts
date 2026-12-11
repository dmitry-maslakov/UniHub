import type { INestApplication } from '@nestjs/common';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { bootApp } from './app.js';
import { accounts, ORIGIN } from './accounts.js';
import { sources } from './sources.js';

// Each admin route once, behind its role. What a request may hold is
// checked on its schema (catalog's values.spec and requests.spec), what a
// command refuses on fakes (course.handlers.spec); a route declares which
// schema it takes, so one bad request each shows it is there.

const SPACE = 'admin-test';

describe('course admin routes', { timeout: 20_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, makeAdmin, userId, ban } = accounts(() => app, mails);
  const as = (cookie: string) => ({
    post: (path: string, body: object) =>
      http().post(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    put: (path: string, body: object) =>
      http().put(path).set('origin', ORIGIN).set('cookie', cookie).send(body),
    delete: (path: string) =>
      http().delete(path).set('origin', ORIGIN).set('cookie', cookie),
    get: (path: string) => http().get(path).set('cookie', cookie),
  });
  const top = (key: string) =>
    `/api/course-links?space=${SPACE}&key=${encodeURIComponent(key)}`;

  let admin: ReturnType<typeof as>;
  let student: ReturnType<typeof as>;

  beforeAll(async () => {
    app = await bootApp({ mails });
    const src = sources(app, SPACE);
    student = as(await signUp('student@admin.test'));
    admin = as(await signUp('admin@admin.test'));
    await makeAdmin('admin@admin.test');
    // a group's connection reads two courses, the student's own a third
    const staff = await src.connection({
      type: 'group',
      id: await src.group('admin-staff', []),
    });
    await src.run(staff, [
      { key: 'site/1388', type: 'course', title: 'OS 2026/27' },
      { key: 'site/open-1', type: 'course', title: 'Kriptografija admina' },
    ]);
    const own = await src.connection({
      type: 'user',
      id: await userId('student@admin.test'),
    });
    await src.run(own, [
      { key: 'site/own-1', type: 'course', title: 'Somebody mreže' },
    ]);
  });

  afterAll(() => app.close());

  it('lets only admins in', async () => {
    await http().post('/api/courses').send({}).expect(401);
    await student
      .post('/api/courses', { slug: 'admin-os', name: 'Operativni sistemi' })
      .expect(403);
  });

  it('shows the queues to admins only, and no progress of a course nobody reads', async () => {
    await http().get('/api/admin/queues').expect(401);
    await student.get('/api/admin/queues').expect(403);
    const { body } = await admin.get('/api/admin/queues').expect(200);
    expect(body.map(({ name }: { name: string }) => name)).toContain('plugins');
    expect(body.map(({ name }: { name: string }) => name)).toEqual(
      expect.arrayContaining(['plugins', 'models', 'search-index']),
    );
    expect(body[0]).toEqual({
      name: expect.any(String),
      waiting: expect.any(Number),
      active: expect.any(Number),
      failed: expect.any(Number),
    });

    await student.get('/api/courses/no-such-course/processing').expect(404);
  });

  it('makes a course, once per slug', async () => {
    const created = await admin
      .post('/api/courses', { slug: 'admin-os', name: ' Operativni sistemi ' })
      .expect(201);
    expect(created.body).toEqual({ id: expect.any(String) });

    await admin
      .post('/api/courses', { slug: 'admin-os', name: 'again' })
      .expect(409);
    await admin.post('/api/courses', { slug: 'Not A Slug' }).expect(400);
  });

  it('links a top item to a course by its space and key, and unlinks it', async () => {
    await admin
      .put('/api/course-links', {
        space: SPACE,
        key: 'site/1388',
        course: 'admin-os',
        year: 2026,
      })
      .expect(204);
    const courses = await admin.get('/api/courses').expect(200);
    expect(courses.body).toContainEqual({
      slug: 'admin-os',
      name: 'Operativni sistemi',
      sources: [SPACE],
      sourceCourses: [
        {
          id: expect.any(String),
          space: SPACE,
          key: 'site/1388',
          title: 'OS 2026/27',
          url: null,
          year: 2026,
          connector: SPACE,
          via: 'admin',
          placedBy: 'admin',
          overridden: false,
        },
      ],
      mode: 'background',
      defaultMode: 'background',
      modeSet: false,
    });

    await admin.delete(top('site/1388')).expect(204);
    const after = await admin.get('/api/courses').expect(200);
    expect(after.body.map(({ slug }: { slug: string }) => slug)).not.toContain(
      'admin-os',
    );
    await admin
      .put('/api/course-links', {
        space: SPACE,
        key: 'site/1388',
        course: 'nope',
      })
      .expect(404);
  });

  it("refuses a top item of a user's own personal connection", async () => {
    const db = app.get(PrismaService);
    await db.connector.create({
      data: {
        id: 'admin-test-uploads',
        transport: 'builtin',
        trust: 'personal',
        perUser: true,
        confirms: false,
      },
    });
    await db.connection.create({
      data: {
        connectorId: 'admin-test-uploads',
        kind: 'k',
        ownerType: 'user',
        ownerId: await userId('student@admin.test'),
        label: 'uploads',
        space: 'p:admin-test-uploads',
      },
    });
    const refused = await admin
      .put('/api/course-links', {
        space: 'p:admin-test-uploads',
        key: 'notes',
        course: 'admin-os',
      })
      .expect(422);
    expect(refused.body.code).toBe('OWN_SPACE');
  });

  it('checks a top item named against its schema', async () => {
    await admin
      .put('/api/course-links', { space: '', key: 'k', course: 'admin-os' })
      .expect(400);
    // text postgres can't look up: refused, not a 500
    await admin
      .delete(`/api/course-links?space=${SPACE}&key=a%00b`)
      .expect(400);
    await admin.delete(`/api/course-links?space=${SPACE}`).expect(400);
  });

  describe('reads', () => {
    let courseId: string;

    beforeAll(async () => {
      courseId = (
        await admin
          .post('/api/courses', { slug: 'admin-nets', name: 'Mreže' })
          .expect(201)
      ).body.id;
      for (const [key, year] of [
        ['site/open-1', 2026],
        ['site/own-1', null],
      ])
        await admin
          .put('/api/course-links', {
            space: SPACE,
            key,
            course: 'admin-nets',
            year,
          })
          .expect(204);
      await admin
        .put(
          `/api/users/${await userId('student@admin.test')}/courses/${courseId}`,
          {},
        )
        .expect(204);
    });

    it('lists hub courses with their links and readers, to admins only', async () => {
      for (const path of [
        '/api/admin/courses',
        '/api/admin/top-items',
        `/api/admin/courses/${courseId}/readers`,
      ])
        await student.get(path).expect(403);
      await http().get('/api/admin/courses').expect(401);

      const { body } = await admin.get('/api/admin/courses').expect(200);
      expect(body).toContainEqual({
        id: courseId,
        slug: 'admin-nets',
        name: 'Mreže',
        readers: 1,
        // a user's own connection's title isn't an admin's to read
        links: [
          {
            space: SPACE,
            key: 'site/open-1',
            year: 2026,
            title: 'Kriptografija admina',
            connectorId: SPACE,
          },
          {
            space: SPACE,
            key: 'site/own-1',
            year: null,
            title: null,
            connectorId: null,
          },
        ],
      });
    });

    it("lists groups' top items to link, by title, and none of a user's own", async () => {
      const { body } = await admin
        .get('/api/admin/top-items?q=KRIPTOGRAFIJA%20admina')
        .expect(200);
      expect(body).toEqual({
        total: 1,
        topItems: [
          {
            space: SPACE,
            key: 'site/open-1',
            title: 'Kriptografija admina',
            connectorId: SPACE,
            course: { id: courseId, slug: 'admin-nets', name: 'Mreže' },
          },
        ],
      });
      const every = await admin
        .get('/api/admin/top-items?limit=200')
        .expect(200);
      expect(
        every.body.topItems.map((t: { key: string }) => t.key),
      ).not.toContain('site/own-1');
      await admin.get('/api/admin/top-items?limit=0').expect(400);
    });

    it("lists a course's readers, and no course's", async () => {
      const { body } = await admin
        .get(`/api/admin/courses/${courseId}/readers`)
        .expect(200);
      expect(body).toEqual([
        {
          userId: await userId('student@admin.test'),
          name: 'Student',
          email: 'student@admin.test',
          banned: false,
        },
      ]);
      await ban('student@admin.test');
      const banned = await admin
        .get(`/api/admin/courses/${courseId}/readers`)
        .expect(200);
      expect(banned.body[0].banned).toBe(true);
      await admin.get('/api/admin/courses/nope/readers').expect(404);
    });
  });
});
