import { Readable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import type { Client } from '@opensearch-project/opensearch';
import type { ConfigType } from '@nestjs/config';
import { catalogConfig } from '../src/catalog/catalog.config.js';
import { topSlug } from '../src/catalog/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import { refId } from '../src/processing/domain/records.js';
import { recordsIndexName } from '../src/processing/infrastructure/search/text-index.mapping.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { testEnv } from './env.js';
import { Uploads } from '../src/uploads/application/uploads.js';
import { MoveIntoItselfError } from '../src/uploads/domain/errors.js';
import { sha256 } from './sha256.js';
import { sourceOf } from './sources.js';

const records = recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX);
const b64 = (s: string) => Buffer.from(s).toString('base64');
const metadata = (meta: Record<string, string>) =>
  Object.entries(meta)
    .map(([k, v]) => `${k} ${b64(v)}`)
    .join(',');

// A user's own files as the whole app serves them: tus, the folder
// routes, and what they become, read, downloaded and found as any course's
// files, by their user alone.
describe('uploads', { timeout: 60_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signIn, signUp, userId, makeAdmin } = accounts(
    () => app,
    mails,
  );
  let opensearch: Client;
  let ana: string;

  const tus = (cookie: string) => ({
    begin: (length: number, meta: Record<string, string>) =>
      http()
        .post('/api/me/uploads')
        .set('cookie', cookie)
        .set('tus-resumable', '1.0.0')
        .set('upload-length', String(length))
        .set('upload-metadata', metadata(meta)),
    part: (location: string, offset: number, bytes: Buffer) =>
      http()
        .patch(location)
        .set('cookie', cookie)
        .set('tus-resumable', '1.0.0')
        .set('upload-offset', String(offset))
        .set('content-type', 'application/offset+octet-stream')
        .send(bytes),
    offset: (location: string) =>
      http().head(location).set('cookie', cookie).set('tus-resumable', '1.0.0'),
  });

  // the bytes uploaded whole, in two parts; the Item id they became
  const upload = async (
    cookie: string,
    name: string,
    content: string,
    parent?: string,
  ) => {
    const bytes = Buffer.from(content);
    const t = tus(cookie);
    const begun = await t
      .begin(bytes.length, {
        name,
        type: 'text/plain',
        sha256: sha256(bytes),
        ...(parent && { parent }),
      })
      .expect(201);
    const location = begun.headers.location;
    const half = Math.floor(bytes.length / 2);
    await t.part(location, 0, bytes.subarray(0, half)).expect(204);
    // cut there: it goes on from where it was
    const at = await t.offset(location).expect(200);
    expect(at.headers['upload-offset']).toBe(String(half));
    const done = await t.part(location, half, bytes.subarray(half)).expect(204);
    return done.headers['upload-item'] as string;
  };

  const usage = async (cookie: string) =>
    (
      await http()
        .get('/api/me/uploads/usage')
        .set('cookie', cookie)
        .expect(200)
    ).body as { bytes: number; items: number };
  const folder = async (cookie: string, title: string, parent?: string) =>
    (
      await http()
        .post('/api/me/uploads/folders')
        .set('cookie', cookie)
        .send({ title, ...(parent && { parent }) })
        .expect(201)
    ).body.id as string;
  const file = (cookie: string, id: string) =>
    http().get(`/api/files/${id}`).set('cookie', cookie);

  beforeAll(async () => {
    app = await bootApp({ mails });
    opensearch = app.get(OPENSEARCH);
    ana = await signUp('ana@uploads.test');
  });

  afterAll(() => app.close());

  it('takes a file by tus, as a run of its own, read and downloaded as any file, and found by its name', async () => {
    const before = await usage(ana);
    const id = await upload(ana, 'semaforizacija.txt', 'semafori i niti');

    expect((await file(ana, id).expect(200)).body).toMatchObject({
      name: 'semaforizacija.txt',
      path: '',
    });
    const content = await http()
      .get(`/api/files/${id}/content`)
      .set('cookie', ana)
      .expect(200);
    expect(content.text).toBe('semafori i niti');
    expect(await usage(ana)).toMatchObject({
      bytes: before.bytes + 15,
      // the default folder and the file
      items: before.items + 2,
    });
    const db = app.get(PrismaService);
    const own = await db.connection.findFirstOrThrow({
      where: {
        connectorId: 'uploads',
        ownerId: await userId('ana@uploads.test'),
      },
    });
    expect(
      await db.run.count({
        where: { connectionId: own.id, trigger: 'user', status: 'succeeded' },
      }),
    ).toBeGreaterThan(0);

    await vi.waitFor(
      async () =>
        expect(
          (
            await opensearch.exists({
              index: records,
              id: refId({ kind: 'title', id: sha256('semafori i niti') }),
              realtime: false,
            })
          ).body,
        ).toBe(true),
      { timeout: 30_000, interval: 200 },
    );
    const found = await http()
      .get('/api/search')
      .query({ q: 'semaforizacija' })
      .set('cookie', ana)
      .expect(200);
    expect(
      found.body.results.map((r: { itemId: string }) => r.itemId),
    ).toContain(id);
  });

  it('takes a file whose bytes come with its POST, an empty one too, and answers one finished as done', async () => {
    const t = tus(ana);
    const empty = await t
      .begin(0, { name: 'empty.txt', sha256: sha256('') })
      .expect(201);
    const emptyId = empty.headers['upload-item'];
    expect(emptyId).toBeDefined();
    await file(ana, emptyId).expect(200);

    const bytes = Buffer.from('sve odjednom');
    const whole = await t
      .begin(bytes.length, { name: 'whole.txt', sha256: sha256(bytes) })
      .set('content-type', 'application/offset+octet-stream')
      .send(bytes)
      .expect(201);
    const id = whole.headers['upload-item'];
    expect(whole.headers['upload-offset']).toBe(String(bytes.length));
    await file(ana, id).expect(200);

    // a client that lost the answer asks again: the same item, no second
    const before = await usage(ana);
    const at = await t.offset(whole.headers.location).expect(200);
    expect(at.headers).toMatchObject({
      'upload-offset': String(bytes.length),
      'upload-item': id,
    });
    const again = await t
      .part(whole.headers.location, bytes.length, Buffer.alloc(0))
      .expect(204);
    expect(again.headers['upload-item']).toBe(id);
    expect(await usage(ana)).toEqual(before);
  });

  it('makes, renames, moves and removes folders and files, the quota following', async () => {
    const os = await folder(ana, 'OS');
    const labs = await folder(ana, 'Labs', os);
    const id = await upload(ana, 'lab1.txt', 'prva vezba', labs);
    expect((await file(ana, id).expect(200)).body).toMatchObject({
      parentId: labs,
      path: 'Labs',
    });
    const before = await usage(ana);

    await http()
      .patch(`/api/me/uploads/items/${labs}`)
      .set('cookie', ana)
      .send({ title: 'Vezbe', parent: null })
      .expect(204);
    const moved = (await file(ana, id).expect(200)).body;
    // right in a top folder of its own now
    expect(moved).toMatchObject({ parentId: null, path: '' });
    await http()
      .patch(`/api/me/uploads/items/${os}`)
      .set('cookie', ana)
      .send({ parent: labs })
      .expect(204);
    await http()
      .patch(`/api/me/uploads/items/${labs}`)
      .set('cookie', ana)
      .send({ parent: os })
      .expect(422);

    await http()
      .delete(`/api/me/uploads/items/${labs}`)
      .set('cookie', ana)
      .expect(204);
    await file(ana, id).expect(404);
    expect(await usage(ana)).toMatchObject({
      bytes: before.bytes - 10,
      // Labs, OS moved into it, and the file
      items: before.items - 3,
    });
    await http()
      .post('/api/me/uploads/folders')
      .set('cookie', ana)
      .send({ title: 42 })
      .expect(400);
  });

  it('refuses before the bytes come a file past one file or the quota left', async () => {
    await tus(ana)
      .begin(3 * 1024 * 1024, { name: 'big', sha256: sha256('x') })
      .expect(413);
    const config = app.get<ConfigType<typeof catalogConfig>>(catalogConfig.KEY);
    const was = config.personalMaxBytes;
    config.personalMaxBytes = (await usage(ana)).bytes + 5;
    try {
      const refused = await tus(ana)
        .begin(6, { name: 'a.txt', sha256: sha256('abcdef') })
        .expect(400);
      expect(JSON.parse(refused.text)).toMatchObject({ code: 'QUOTA' });
    } finally {
      config.personalMaxBytes = was;
    }
  });

  it('moves two folders into each other at once no further than one into the other, and takes back a file whose bytes are refused', async () => {
    const uploads = app.get(Uploads);
    const me = await userId('ana@uploads.test');
    const a = await uploads.createFolder(me, 'A');
    const b = await uploads.createFolder(me, 'B');
    const moves = await Promise.allSettled([
      uploads.update(me, a, { parent: b }),
      uploads.update(me, b, { parent: a }),
    ]);
    expect(moves.map((m) => m.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(
      moves.flatMap((m) => (m.status === 'rejected' ? [m.reason] : [])),
    ).toEqual([expect.any(MoveIntoItselfError)]);

    const before = await usage(ana);
    await expect(
      uploads.finish(
        me,
        { name: 'wrong.txt', sha256: sha256('other'), size: 3, parent: a },
        () => Readable.from([Buffer.from('abc')]),
      ),
    ).rejects.toThrow();
    expect(await usage(ana)).toEqual(before);
  });

  it("is no one else's: another user and an admin neither read it nor touch it", async () => {
    const id = await upload(ana, 'tajno.txt', 'samo moje');
    const t = tus(ana);
    const { location } = (
      await t.begin(4, { name: 'x.txt', sha256: sha256('abcd') }).expect(201)
    ).headers;
    const bo = await signUp('bo@uploads.test');
    await signUp('admin@uploads.test');
    await makeAdmin('admin@uploads.test');
    const admin = await signIn('admin@uploads.test', 'correct horse 1');

    await file(bo, id).expect(404);
    await tus(bo).offset(location).expect(404);
    await tus(bo).part(location, 0, Buffer.from('abcd')).expect(404);
    await http()
      .patch(`/api/me/uploads/items/${id}`)
      .set('cookie', bo)
      .send({ title: 'mine' })
      .expect(404);
    await http()
      .delete(`/api/me/uploads/items/${id}`)
      .set('cookie', bo)
      .expect(404);
    await file(admin, id).expect(404);
    await file(ana, id).expect(200);

    // nor puts anything under ana's folder, nor shows it in a course
    const anaFolder = await folder(ana, 'Privatno');
    await http()
      .post('/api/me/uploads/folders')
      .set('cookie', bo)
      .send({ title: 'in', parent: anaFolder })
      .expect(404);
    await tus(bo)
      .begin(4, { name: 'in.txt', sha256: sha256('abcd'), parent: anaFolder })
      .expect(404);
    await http()
      .put(`/api/me/uploads/items/${anaFolder}/course`)
      .set('cookie', bo)
      .send({ course: topSlug('uploads-e2e', 'os') })
      .expect(404);
    expect(
      await app
        .get(PrismaService)
        .link.count({ where: { parentId: anaFolder } }),
    ).toBe(0);
  });

  it('shows a top folder in a course the user reads, to them alone, as a placement of it', async () => {
    const db = app.get(PrismaService);
    const anaId = await userId('ana@uploads.test');
    const { id: group } = await db.group.create({
      data: {
        slug: 'uploads-e2e',
        name: 'uploads-e2e',
        members: { create: [{ userId: anaId, source: 'manual' }] },
      },
    });
    const source = await sourceOf(app, {
      connector: 'uploads-e2e',
      owner: { type: 'group', id: group },
    });
    await source.send([{ key: 'os', type: 'course', title: 'OS' }]);
    const os = topSlug('uploads-e2e', 'os');
    const notes = await folder(ana, 'Beleske');

    await http()
      .put(`/api/me/uploads/items/${notes}/course`)
      .set('cookie', ana)
      .send({ course: topSlug('uploads-e2e', 'nope') })
      .expect(404);
    await http()
      .put(`/api/me/uploads/items/${notes}/course`)
      .set('cookie', ana)
      .send({ course: os })
      .expect(204);
    const course = await http()
      .get(`/api/courses/${os}`)
      .set('cookie', ana)
      .expect(200);
    expect(course.body.sourceCourses).toContainEqual(
      expect.objectContaining({
        title: 'Beleske',
        connector: 'uploads',
        via: 'own',
        placedBy: 'you',
      }),
    );
    await http()
      .delete(`/api/me/uploads/items/${notes}/course`)
      .set('cookie', ana)
      .expect(204);
    // a course of its own again
    const mine = await http()
      .get('/api/courses')
      .set('cookie', ana)
      .expect(200);
    expect(mine.body).toContainEqual(
      expect.objectContaining({
        name: 'Beleske',
        sourceCourses: [expect.objectContaining({ placedBy: null })],
      }),
    );
  });

  it("keeps the uploads' connection the hub's: not connected, configured or read now by hand", async () => {
    const dee = await signUp('dee@uploads.test');
    await folder(dee, 'A');
    const connectors = await http()
      .get('/api/connectors')
      .set('cookie', dee)
      .expect(200);
    // for its name alone: nothing of it to connect
    expect(connectors.body).toContainEqual(
      expect.objectContaining({ id: 'uploads', kinds: [] }),
    );
    const [own] = (
      await http().get('/api/me/connections').set('cookie', dee).expect(200)
    ).body as { id: string; connector: string; perUser: boolean }[];
    expect(own).toMatchObject({ connector: 'uploads', perUser: true });
    const refused = [
      () =>
        http()
          .post('/api/me/connections/configure')
          .send({ connector: 'uploads', kind: 'files', answers: {} }),
      () =>
        http()
          .post(`/api/me/connections/${own.id}/configure`)
          .send({ answers: {} }),
      () => http().post(`/api/me/connections/${own.id}/sync`),
    ];
    for (const request of refused) {
      const answer = await request().set('cookie', dee);
      expect(answer.status).toBe(422);
      expect(answer.body).toMatchObject({ code: 'PER_USER_CONNECTOR' });
    }
  });

  it("makes one connection of a user's first writes at once", async () => {
    const cy = await signUp('cy@uploads.test');
    await Promise.all([folder(cy, 'A'), folder(cy, 'B'), folder(cy, 'C')]);
    expect(
      await app.get(PrismaService).connection.count({
        where: {
          connectorId: 'uploads',
          ownerId: await userId('cy@uploads.test'),
        },
      }),
    ).toBe(1);
  });
});
