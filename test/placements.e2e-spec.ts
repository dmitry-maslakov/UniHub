import type { INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import { Readable } from '../src/access/application/readable.js';
import {
  LinkTopItemCommand,
  ListFindingsQuery,
  SharedContentQuery,
  Slug,
  topSlug,
} from '../src/catalog/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { sourceOf, type Source } from './sources.js';

const CONNECTOR = 'placements-e2e';
const OS = 'placements-e2e-os';

interface SourceCourse {
  id: string;
  key: string;
  year: number | null;
  placedBy: string | null;
  overridden: boolean;
}

// A user's courses of their own placed in others, through the routes:
// where a course goes, what it shows and suggests, refused placements
// answered by their codes, and the findings named by their top items. The
// rules (who wins, chains, cycles, the suggestion's choice) are the unit
// specs'.
describe('course placements', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId } = accounts(() => app, mails);
  let ana: string;
  let own: Source;
  const hashes: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const notesSlug = topSlug(CONNECTOR, 'notes');
  const labsSlug = topSlug(CONNECTOR, 'labs');

  const get = (path: string) => http().get(path).set('cookie', ana);
  const place = (topItemId: string, body: object) =>
    http().put(`/api/me/placements/${topItemId}`).set('cookie', ana).send(body);
  const slugs = async () =>
    (await get('/api/courses').expect(200)).body.map(
      (c: { slug: string }) => c.slug,
    );
  const topsOf = async (slug: string) =>
    (await get(`/api/courses/${slug}`).expect(200)).body
      .sourceCourses as SourceCourse[];
  const itemId = async (source: Source, key: string) =>
    (
      await app.get(PrismaService).link.findFirstOrThrow({
        where: { connectionId: source.connectionId, item: { key } },
        select: { itemId: true },
      })
    ).itemId;
  // a course and its files, each of its text
  const course = async (source: Source, key: string, files: string[]) => {
    await source.send([
      { key, type: 'course', title: key },
      ...files.map((text) => ({
        key: `${key}/${text}`,
        parent: key,
        type: 'file',
        title: `${text}.txt`,
        contentId: `${key}/${text}@1`,
      })),
    ]);
    for (const text of files)
      hashes[text] = await source.upload(`${key}/${text}@1`, text);
    ids[key] = await itemId(source, key);
  };

  beforeAll(async () => {
    app = await bootApp({ mails });
    ana = await signUp('ana@placements.test');
    const anaId = await userId('ana@placements.test');
    const db = app.get(PrismaService);
    const { id: group } = await db.group.create({
      data: {
        slug: 'placements-e2e',
        name: 'placements-e2e',
        members: { create: [{ userId: anaId, source: 'manual' }] },
      },
    });
    // her group's os, an admin's course; her own notes, holding two of its
    // files' bytes, and labs
    const groups = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'group', id: group },
    });
    own = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'user', id: anaId },
    });
    await course(groups, 'os', ['alpha', 'beta', 'gamma']);
    await course(own, 'notes', ['alpha', 'beta']);
    await course(own, 'labs', []);
    // another user's own, with the same bytes: never hers to count
    const bo = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'user', id: 'placements-e2e-bo' },
    });
    await course(bo, 'theirs', ['alpha', 'beta']);
    await db.course.create({ data: { slug: OS, name: 'OS' } });
    await app
      .get(CommandBus)
      .execute(
        new LinkTopItemCommand(
          Slug.parse(OS),
          { space: CONNECTOR, key: 'os' },
          null,
        ),
      );
  });

  afterAll(() => app.close());

  it('suggests the course on My courses a course of hers shares files with', async () => {
    // os is a group's, in the background till she keeps it on My courses
    expect(
      (await get(`/api/courses/${notesSlug}`).expect(200)).body.suggestedInto,
    ).toBeNull();
    await http()
      .put(`/api/courses/${OS}/mode`)
      .set('cookie', ana)
      .send({ mode: 'main' })
      .expect(204);
    await http()
      .put(`/api/courses/${notesSlug}/mode`)
      .set('cookie', ana)
      .send({ mode: 'search' })
      .expect(204);
    expect(
      (await get(`/api/courses/${notesSlug}`).expect(200)).body.suggestedInto,
    ).toEqual({ slug: OS, name: 'OS', shared: 2 });
  });

  it('places a course of hers in another, read there with its items and files, and takes it out', async () => {
    await place(ids.notes, { into: OS, year: 2026 }).expect(204);

    expect(await slugs()).not.toContain(notesSlug);
    expect(await topsOf(OS)).toEqual([
      expect.objectContaining({ key: 'os', placedBy: 'admin', year: null }),
      expect.objectContaining({ key: 'notes', placedBy: 'you', year: 2026 }),
    ]);
    const files = (await get(`/api/courses/${OS}/files`).expect(200)).body;
    expect(
      files.filter(
        (f: { sourceCourseId: string }) => f.sourceCourseId === ids.notes,
      ),
    ).toHaveLength(2);
    // what's found in it is under its own top item, which search names by
    // the course it's in
    const reader = await app
      .get(Readable)
      .reader(await userId('ana@placements.test'));
    const findings = await app
      .get(QueryBus)
      .execute(
        new ListFindingsQuery(reader.scope, [hashes.alpha as ContentHash]),
      );
    expect(findings.map(({ rootId }) => rootId)).toEqual(
      expect.arrayContaining([ids.os, ids.notes]),
    );
    expect(findings).toHaveLength(2);

    await http()
      .delete(`/api/me/placements/${ids.notes}`)
      .set('cookie', ana)
      .expect(204);
    expect(await slugs()).toContain(notesSlug);
    expect(await topsOf(notesSlug)).toEqual([
      expect.objectContaining({ key: 'notes', placedBy: null }),
    ]);
  });

  it('answers what it refuses by its code', async () => {
    await place(ids.labs, { into: 'placements-e2e-nope' })
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('NOT_READABLE'));
    await place('00000000-0000-4000-8000-000000000000', { into: OS }).expect(
      404,
    );
    await place(ids.os, { into: labsSlug })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('ADMIN_LINKED'));
    await place(ids.labs, { into: labsSlug })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('INTO_ITSELF'));
    await place(ids.labs, { into: 'Not A Slug' }).expect(400);
  });

  it('counts the contents she shares with a course by her own links alone', async () => {
    const reader = await app
      .get(Readable)
      .reader(await userId('ana@placements.test'));
    const shared = await app
      .get(QueryBus)
      .execute(
        new SharedContentQuery(reader, [ids.notes], [ids.os, ids.theirs]),
      );
    expect(shared).toEqual(
      [hashes.alpha, hashes.beta]
        .sort()
        .map((hash) => ({ candidateRootId: ids.os, hash })),
    );
  });
});
