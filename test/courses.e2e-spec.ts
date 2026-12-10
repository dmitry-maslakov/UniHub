import type { INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  AcademicYear,
  CourseName,
  CourseSlugTakenError,
  CreateCourseCommand,
  GetCourseFileQuery,
  GetCourseItemQuery,
  CourseRootsQuery,
  LinkOwnTopItemCommand,
  LinkTopItemCommand,
  ListCourseContentsQuery,
  ListCourseFilesQuery,
  ListCourseItemsQuery,
  ListCoursesQuery,
  ListHubCoursesQuery,
  ListLinkableTopItemsQuery,
  NotOwnTopItemError,
  RunWriter,
  Slug,
  topSlug,
  UnlinkOwnTopItemCommand,
  UnlinkTopItemCommand,
  type Reader,
} from '../src/catalog/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { bootApp } from './app.js';
import { sha256 } from './sha256.js';
import { sources } from './sources.js';

// Catalog's reader queries on Postgres, their SQL: which links a reader's
// scope reads (read/access.ts, its cases are scope.spec's and access.spec's),
// an item once whatever reaches it, its metadata from the reader's first
// tier, top items grouped into courses, items apart from files, a file's
// path, and what admins read. Users are ids here: catalog knows none.
const SPACE = 'courses-e2e';

describe('reading courses', { timeout: 20_000 }, () => {
  let app: INestApplication;
  let queries: QueryBus;
  let commands: CommandBus;
  const src = () => sources(app, SPACE);
  let ana: string;
  let ftn: string;
  let other: string;

  // what ana reads: her own connection, then her group's; or only through
  // a grant of these top items
  const reader = (
    connectionIds: string[],
    grantRoots: string[] = [],
  ): Reader => ({
    scope: {
      all: false,
      connectionIds,
      setIds: [],
      grantRoots,
      at: new Date(),
    },
    prefer: connectionIds.map((id) => ({ connectionIds: [id], setIds: [] })),
  });
  const anaReads = () => reader([ana, ftn]);

  beforeAll(async () => {
    app = await bootApp();
    queries = app.get(QueryBus);
    commands = app.get(CommandBus);
    const s = src();
    ana = await s.connection({ type: 'user', id: 'courses-e2e-ana' });
    ftn = await s.connection({ type: 'group', id: 'courses-e2e-ftn' });
    other = await s.connection({ type: 'user', id: 'courses-e2e-bo' });
    // ana's own sees os as "OS (mine)", with a folder, a file in it, a post
    // with a file attached and a file locked to her
    await s.run(
      ana,
      [
        { key: 'os', type: 'course', title: 'OS (mine)' },
        { key: 'os/labs', parent: 'os', type: 'folder', title: 'Labs' },
        {
          key: 'os/lab1',
          parent: 'os/labs',
          type: 'file',
          title: 'lab1.pdf',
          mime: 'application/pdf',
          size: 5,
          contentId: 'lab1@1',
        },
        {
          key: 'os/post',
          parent: 'os',
          type: 'announcement',
          title: 'Exam',
          publishedAt: new Date('2026-11-02'),
          text: 'on Monday',
        },
        {
          key: 'os/old',
          parent: 'os',
          type: 'announcement',
          title: 'Welcome',
          publishedAt: new Date('2026-10-01'),
        },
        {
          key: 'os/att',
          parent: 'os/post',
          type: 'attachment',
          title: 'exam.pdf',
          contentId: 'att@1',
        },
      ],
      { 'lab1@1': Buffer.from('lab one'), 'att@1': Buffer.from('attached') },
    );
    // the group's sees os as "OS", and net; bo's own sees net alone
    await s.run(ftn, [
      { key: 'os', type: 'course', title: 'OS' },
      { key: 'net', type: 'course', title: 'Networks' },
      {
        key: 'net/notes',
        parent: 'net',
        type: 'file',
        title: 'notes.pdf',
        contentId: 'notes@1',
      },
    ]);
    await s.run(other, [
      { key: 'ml', type: 'course', title: 'ML' },
      { key: 'net', type: 'course', title: 'Net (bo)' },
    ]);
  });

  afterAll(() => app.close());

  const courses = (r: Reader) => queries.execute(new ListCoursesQuery(r));
  const mine = async (r: Reader) =>
    (await courses(r)).filter(({ tops }) =>
      tops.some(({ space }) => space === SPACE),
    );

  it("reads each top item once, by the first tier that reaches it, and no one else's", async () => {
    const listed = await mine(anaReads());
    expect(
      listed.map(({ slug, name, tops }) => [
        slug,
        name,
        tops.map(({ tier }) => tier),
      ]),
    ).toEqual([
      [topSlug(SPACE, 'net'), 'Networks', [1]],
      [topSlug(SPACE, 'os'), 'OS (mine)', [0]],
    ]);
    // the group's first, its title
    const groupFirst = reader([ftn, ana]);
    expect((await mine(groupFirst)).map(({ name }) => name)).toContain('OS');
  });

  it('groups the top items an admin linked under their course, by space and key', async () => {
    await commands.execute(
      new CreateCourseCommand(
        Slug.parse('courses-e2e-os'),
        CourseName.parse('Operativni sistemi'),
      ),
    );
    for (const [key, year] of [
      ['os', 2026],
      ['net', null],
    ] as const)
      await commands.execute(
        new LinkTopItemCommand(
          Slug.parse('courses-e2e-os'),
          { space: SPACE, key },
          year === null ? null : AcademicYear.parse(year),
        ),
      );
    const [course] = await mine(anaReads());
    expect(course).toMatchObject({
      slug: 'courses-e2e-os',
      name: 'Operativni sistemi',
      tops: [
        { key: 'os', year: 2026 },
        { key: 'net', year: null },
      ],
    });
    await commands.execute(
      new UnlinkTopItemCommand({ space: SPACE, key: 'net' }),
    );
    expect((await mine(anaReads())).map(({ slug }) => slug)).toContain(
      topSlug(SPACE, 'net'),
    );
    await expect(
      commands.execute(
        new CreateCourseCommand(
          Slug.parse('courses-e2e-os'),
          CourseName.parse('again'),
        ),
      ),
    ).rejects.toBeInstanceOf(CourseSlugTakenError);
  });

  it('lists items without content newest first, and files by path and name', async () => {
    const os = await src().itemId('os');
    const items = await queries.execute(
      new ListCourseItemsQuery(anaReads(), [os], 0, 10),
    );
    expect(items.map(({ title, parentId }) => [title, parentId])).toEqual([
      ['Exam', null],
      ['Welcome', null],
      ['Labs', null],
    ]);
    expect(items[0].textHash).toBe(sha256('on Monday'));

    const files = await queries.execute(
      new ListCourseFilesQuery(anaReads(), [os], 0, 10),
    );
    expect(
      files.map(({ name, path, contentHash, size }) => [
        name,
        path,
        contentHash,
        size,
      ]),
    ).toEqual([
      ['exam.pdf', 'Exam', sha256('attached'), null],
      ['lab1.pdf', 'Labs', sha256('lab one'), 5],
    ]);
    const post = await src().itemId('os/post');
    expect(
      (
        await queries.execute(
          new ListCourseFilesQuery(anaReads(), [os], 0, 10, post),
        )
      ).map(({ name }) => name),
    ).toEqual(['exam.pdf']);
    expect(
      await queries.execute(new ListCourseFilesQuery(anaReads(), [os], 1, 10)),
    ).toHaveLength(1);
  });

  it('finds an item or a file by its id only through a link the reader reads', async () => {
    const lab = await src().itemId('os/lab1');
    const post = await src().itemId('os/post');
    expect(
      await queries.execute(new GetCourseFileQuery(anaReads(), lab)),
    ).toMatchObject({
      name: 'lab1.pdf',
      path: 'Labs',
      mime: 'application/pdf',
    });
    expect(
      await queries.execute(new GetCourseItemQuery(anaReads(), post)),
    ).toMatchObject({ title: 'Exam', type: 'announcement' });
    // the group's connection has neither; a file isn't an item
    for (const query of [
      new GetCourseFileQuery(reader([ftn]), lab),
      new GetCourseItemQuery(reader([ftn]), post),
      new GetCourseItemQuery(anaReads(), lab),
    ])
      expect(await queries.execute(query)).toBeNull();
  });

  it("reads through a grant a group's links under the top item, never a user's own", async () => {
    const net = await src().itemId('net');
    const granted = reader([], [net]);
    expect((await mine(granted)).map(({ tops }) => tops[0].title)).toEqual([
      'Networks',
    ]);
    // the group's connection's file under it; bo's own net isn't read
    expect(
      (await queries.execute(new ListCourseContentsQuery(granted, [net])))
        .length,
    ).toBe(0);
    expect(
      await queries.execute(new ListCourseFilesQuery(granted, [net], 0, 10)),
    ).toMatchObject([{ name: 'notes.pdf', contentHash: null }]);
  });

  it("names a top item to admins by groups' links alone", async () => {
    const hub = await queries.execute(new ListHubCoursesQuery());
    expect(hub.find(({ slug }) => slug === 'courses-e2e-os')).toMatchObject({
      links: [{ space: SPACE, key: 'os', year: 2026, title: 'OS' }],
    });
    const linkable = (
      await queries.execute(new ListLinkableTopItemsQuery())
    ).filter(({ space }) => space === SPACE);
    expect(
      linkable
        .map(({ key, course }) => [key, course?.slug ?? null])
        .sort(([a], [b]) => (a! < b! ? -1 : 1)),
    ).toEqual([
      ['net', null],
      ['os', 'courses-e2e-os'],
    ]);
  });

  // an admin's reader: every link but other users' own connections'
  const adminReads = (viewer: string): Reader => ({
    scope: { all: true, viewer },
    prefer: [],
  });
  const topKeys = async (r: Reader) =>
    (await courses(r))
      .flatMap(({ tops }) => tops)
      .filter(({ space }) => space === SPACE)
      .map(({ key }) => key)
      .sort();

  it("reads as an admin every link but another user's own connection's", async () => {
    // bo's own ml, and his own net beside the group's, aren't ana's to read
    expect(await topKeys(adminReads('courses-e2e-ana'))).toEqual(['net', 'os']);
    expect(await topKeys(adminReads('courses-e2e-bo'))).toEqual([
      'ml',
      'net',
      'os',
    ]);
    const net = await src().itemId('net');
    expect(
      await queries.execute(
        new ListCourseFilesQuery(adminReads('courses-e2e-ana'), [net], 0, 10),
      ),
    ).toMatchObject([{ name: 'notes.pdf' }]);
  });

  it('shows a user their own top item in the course they link it to, and no one else', async () => {
    const db = app.get(PrismaService);
    await db.connector.create({
      data: {
        id: 'courses-e2e-drop',
        transport: 'builtin',
        trust: 'personal',
        perUser: true,
        confirms: false,
      },
    });
    const { id: own } = await db.connection.create({
      data: {
        connectorId: 'courses-e2e-drop',
        kind: 'k',
        ownerType: 'user',
        ownerId: 'courses-e2e-ana',
        label: 'drop',
        space: 'pending',
      },
    });
    const space = `p:${own}`;
    await db.connection.update({ where: { id: own }, data: { space } });
    const { id: runId } = await db.run.create({
      data: { connectionId: own, trigger: 'manual', status: 'succeeded' },
    });
    await app
      .get(RunWriter)
      .upsert(
        { runId, connectionId: own, space, trusted: false, topType: 'course' },
        [
          { key: 'notes', type: 'course', title: 'My notes' },
          { key: 'notes/1', parent: 'notes', type: 'file', title: 'n.pdf' },
        ],
      );
    const { id: notes } = await db.item.findUniqueOrThrow({
      where: { space_key: { space, key: 'notes' } },
    });
    const os = Slug.parse('courses-e2e-os');

    await expect(
      commands.execute(
        new LinkOwnTopItemCommand('courses-e2e-bo', notes, os, null),
      ),
    ).rejects.toBeInstanceOf(NotOwnTopItemError);
    const osItem = await src().itemId('os');
    await expect(
      commands.execute(
        new LinkOwnTopItemCommand('courses-e2e-ana', osItem, os, null),
      ),
    ).rejects.toBeInstanceOf(NotOwnTopItemError);
    await commands.execute(
      new LinkOwnTopItemCommand('courses-e2e-ana', notes, os, null),
    );

    const course = (await courses(reader([own, ana, ftn]))).find(
      ({ slug }) => slug === 'courses-e2e-os',
    );
    expect(course?.tops.map(({ key }) => key)).toEqual(['os', 'notes']);
    // a grant of the course, an admin and the admins' list don't show it
    const { id: courseId } = (await db.course.findUniqueOrThrow({
      where: { slug: 'courses-e2e-os' },
    }))!;
    const roots = await queries.execute(new CourseRootsQuery([courseId]));
    expect(roots).toContain(notes);
    const ownKeys = async (r: Reader) =>
      (await courses(r))
        .flatMap(({ tops }) => tops)
        .filter((top) => top.space === space);
    expect(await ownKeys(reader([], roots))).toEqual([]);
    expect(await ownKeys(adminReads('courses-e2e-bo'))).toEqual([]);
    expect(await ownKeys(adminReads('courses-e2e-ana'))).toHaveLength(1);
    const hub = await queries.execute(new ListHubCoursesQuery());
    expect(
      hub
        .find(({ slug }) => slug === 'courses-e2e-os')
        ?.links.map((l) => l.space),
    ).not.toContain(space);

    expect(
      await commands.execute(
        new UnlinkOwnTopItemCommand('courses-e2e-ana', notes),
      ),
    ).toEqual({ changed: true });
  });
});
