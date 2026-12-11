import type { INestApplication } from '@nestjs/common';
import type { Client } from '@opensearch-project/opensearch';
import { PluginName } from '@app/kernel';
import { topSlug } from '../src/catalog/contracts.js';
import { ALL_GROUP } from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import {
  EmbedderUnavailableError,
  QueryEmbedder,
} from '../src/processing/application/ports.js';
import { refId } from '../src/processing/domain/records.js';
import { keyId } from '../src/processing/domain/representation.js';
import {
  indexName,
  recordsIndexName,
} from '../src/processing/infrastructure/search/text-index.mapping.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { testEnv, testVectors } from './env.js';
import { FakePluginsModule } from './fake-plugins.js';
import { sha256 } from './sha256.js';
import { noneForEveryone, sourceOf, type Source } from './sources.js';

// Search as users get it, GET /api/search and the MCP tool search, on
// OpenSearch. Which hashes CourseSearch looks through and how it shows what
// is found is checked on fakes (course-search.spec.ts), what the index
// answers on its own (search.e2e-spec.ts). Here, what only the whole app
// shows: bytes or a text of a connection the user doesn't read never come
// back however well they match, by their words or their meaning, nor an
// item removed; a file comes once however many of its pages match, and is
// found by its name with no text at all; the limit is one count for REST
// and MCP. Each search counts against it, so each case has a user of its
// own. By meaning, knn always has nearest files, so a search answers up to
// its limit: the cases check the best ones, and the exact list by the words
// alone (byWordsNext).

const CONNECTOR = 'search-api-test';
const texts = indexName(testEnv.OPENSEARCH_INDEX_PREFIX, testVectors);
const records = recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX, testVectors);
const fakeText = PluginName.parse('fake-text');
// the course everyone reads, as the hub names a top item no course links
const OURS = topSlug(CONNECTOR, 'ours');

interface Result {
  type: 'file' | 'member' | 'post';
  itemId: string;
  course: string | null;
  pages: { page: number }[];
  sameContentIn: string[];
}

describe('search API', { timeout: 60_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, post, signUp, userId } = accounts(() => app, mails);
  let opensearch: Client;
  // the group of everyone's connection, and one only its owner reads
  let ours: Source;
  let theirs: Source;
  // items by their keys
  const items: Record<string, string> = {};

  const search = (cookie: string, query: Record<string, string | number>) =>
    http().get('/api/search').query(query).set('cookie', cookie);
  const found = async (cookie: string, q: string, limit = 10) =>
    (await search(cookie, { q, limit }).expect(200)).body.results as Result[];
  const ids = (results: Result[]) => results.map((r) => r.itemId);
  // the next search by the words alone, as while the query embedder is away
  const byWordsNext = () =>
    vi
      .spyOn(app.get(QueryEmbedder), 'embed')
      .mockRejectedValueOnce(
        new EmbedderUnavailableError('embedder.invalid: ENOTFOUND'),
      );
  const tool = (key: string, args: object) =>
    http()
      .post('/api/mcp')
      .set('accept', 'application/json, text/event-stream')
      .set('x-api-key', key)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search', arguments: args },
      })
      .expect(200)
      .then(
        (res) =>
          res.body.result as { isError?: boolean; content: { text: string }[] },
      );

  // a document there in whole once its manifest is, and searchable: realtime:
  // false sees what a search does, a get finds it before the refresh
  const indexed = (index: string, id: string) =>
    vi.waitFor(
      async () =>
        expect(
          (await opensearch.exists({ index, id, realtime: false })).body,
        ).toBe(true),
      { timeout: 20_000, interval: 200 },
    );
  const itemId = async (source: Source, key: string) =>
    (
      await app.get(PrismaService).link.findFirstOrThrow({
        where: { connectionId: source.connectionId, item: { key } },
        select: { itemId: true },
      })
    ).itemId;
  // a file under a course, its text in the index
  const upload = async (source: Source, key: string, text: string) => {
    await source.send([
      {
        key,
        parent: 'ours',
        type: 'file',
        title: `${key}.txt`,
        contentId: `${key}@1`,
      },
    ]);
    const hash = await source.upload(`${key}@1`, text);
    await indexed(
      texts,
      keyId({ hash: hash as never, processor: fakeText, version: 1 }),
    );
    items[key] = await itemId(source, key);
  };
  const announce = async (source: Source, key: string, html: string) => {
    await source.send([
      {
        key,
        parent: 'ours',
        type: 'announcement',
        title: 'Obaveštenje',
        text: html,
      },
    ]);
    await indexed(records, refId({ kind: 'text', id: sha256(html) }));
    items[key] = await itemId(source, key);
  };
  // a file no processor takes, its name all there is to find
  const picture = async (source: Source, key: string, name: string) => {
    await source.send([
      { key, parent: 'ours', type: 'file', title: name, contentId: `${key}@1` },
    ]);
    const hash = await source.upload(`${key}@1`, '\x89PNG');
    await indexed(records, refId({ kind: 'title', id: hash as never }));
    items[key] = await itemId(source, key);
  };
  // a user, signed in
  const reader = (name: string) => signUp(`${name}@search.test`);
  const keyOf = async (cookie: string) =>
    (await post('/api-key/create', { name: 'agent' }, cookie).expect(200)).body
      .key as string;
  const course = [{ key: 'ours', type: 'course', title: 'Ours' }];

  beforeAll(async () => {
    app = await bootApp({ mails, imports: [FakePluginsModule] });
    opensearch = app.get(OPENSEARCH);
    await noneForEveryone(app);
    ours = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'group', id: ALL_GROUP },
    });
    await reader('owner');
    theirs = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'user', id: await userId('owner@search.test') },
    });
    await ours.send(course);
    await theirs.send(course);

    // the query itself, word for word, in a connection most users don't read
    await upload(theirs, 'secret', 'semafor tajna lozinka');
    await upload(ours, 'os', 'semafor u operativnim sistemima');
    await upload(ours, 'networks', 'potpuno drugi tekst o mrežama');
    await upload(ours, 'exam', 'raspored ispita jun');
    await upload(ours, 'lectures', 'raspored predavanja');
    // fake-text makes a page of each part between form feeds
    const book = Array.from(
      { length: 12 },
      (_, i) => `protokol i opet protokol, strana ${i + 1}`,
    );
    await upload(ours, 'book', book.join('\f'));
    for (const n of [1, 2, 3])
      await upload(ours, `sheet-${n}`, `protokol, list ${n}`);
    await announce(
      ours,
      'ours-post',
      '<p>Kolokvijum iz <b>niti</b> je u petak.</p>',
    );
    await announce(
      theirs,
      'their-post',
      '<p>Kolokvijum iz niti je u petak, sala 2.</p>',
    );
    await picture(ours, 'diagram', 'dijagram-stanja.png');
    // each file waits for its job, maybe behind the texts other specs left
    // (the reconcile at start queues them): past a hook's 10 s on ci
  }, 60_000);

  afterAll(() => app.close());
  afterEach(() => vi.restoreAllMocks());

  it("finds nothing of a connection the user doesn't read, however well it matches, and the user's own at once", async () => {
    const student = await reader('acl');

    const results = await found(student, 'semafor tajna lozinka');

    expect(ids(results)[0]).toBe(items.os);
    // by the meaning alone, no word in common: knn looked through what the
    // user reads, and nothing else
    expect(ids(results)).toContain(items.networks);
    expect(ids(results)).not.toContain(items.secret);
    expect(new Set(results.map((r) => r.course))).toEqual(new Set([OURS]));
    expect(results[0]).toMatchObject({ sameContentIn: [] });

    byWordsNext();
    expect(ids(await found(student, 'semafor tajna lozinka'))).toEqual([
      items.os,
    ]);

    // the same bytes in a connection of the user's own: the next search
    // finds them, a scope of its own
    const own = await sourceOf(app, {
      connector: CONNECTOR,
      owner: { type: 'user', id: await userId('acl@search.test') },
    });
    await own.send([
      ...course,
      {
        key: 'mine',
        parent: 'ours',
        type: 'file',
        title: 'mine.txt',
        contentId: 'os@1',
      },
    ]);
    const mine = await itemId(own, 'mine');
    const after = await found(student, 'semafor tajna lozinka');
    expect(after.find((r) => r.itemId === mine)).toMatchObject({
      sameContentIn: [items.os],
    });
  });

  it('finds an item of a connection the user reads by its text, none of another, through the route and the tool alike', async () => {
    const student = await reader('posts');
    const key = await keyOf(student);

    const results = await found(student, 'kolokvijum iz niti');

    expect(results[0]).toEqual({
      type: 'post',
      itemId: items['ours-post'],
      kind: 'announcement',
      title: 'Obaveštenje',
      url: null,
      publishedAt: null,
      course: OURS,
      courseName: 'Ours',
      snippet: expect.objectContaining({
        text: 'Kolokvijum iz niti je u petak.',
      }),
    });
    expect(ids(results)).not.toContain(items['their-post']);
    const mcp = await tool(key, { q: 'kolokvijum iz niti' });
    expect(JSON.parse(mcp.content[0].text)).toEqual({ results });
    byWordsNext();
    expect(ids(await found(student, 'kolokvijum iz niti'))).toEqual([
      items['ours-post'],
    ]);
  });

  it('searches files or posts only when asked, through the route and the tool alike', async () => {
    const student = await reader('kinds');
    const key = await keyOf(student);
    const kinds = (results: Result[]) => [
      ...new Set(results.map((r) => r.type)),
    ];

    expect(kinds(await found(student, 'kolokvijum iz niti'))).toEqual(
      expect.arrayContaining(['post']),
    );
    const posted = (
      await search(student, { q: 'kolokvijum iz niti', type: 'posts' }).expect(
        200,
      )
    ).body.results as Result[];
    const filed = (
      await search(student, { q: 'kolokvijum iz niti', type: 'files' }).expect(
        200,
      )
    ).body.results as Result[];
    expect(kinds(posted)).toEqual(['post']);
    expect(filed).not.toEqual([]);
    expect(kinds(filed)).not.toContain('post');
    const mcp = await tool(key, { q: 'kolokvijum iz niti', type: 'posts' });
    expect(JSON.parse(mcp.content[0].text)).toEqual({ results: posted });
    await search(student, { q: 'semafor', type: 'folders' }).expect(400);
  });

  it('finds a file with no text by its name, and nothing of a removed item from then on', async () => {
    const student = await reader('names');

    byWordsNext();
    expect(await found(student, 'dijagram')).toEqual([
      expect.objectContaining({
        type: 'file',
        itemId: items.diagram,
        pages: [],
        matchedName: {
          text: 'dijagram-stanja.png',
          highlights: [[0, 8]],
        },
      }),
    ]);

    await app.get(PrismaService).link.deleteMany({
      where: { connectionId: ours.connectionId, item: { key: 'ours-post' } },
    });

    byWordsNext();
    expect(await found(student, 'kolokvijum')).toEqual([]);
  });

  it('finds nothing of a removed file from then on', async () => {
    const student = await reader('removed');
    const exam = async () => ids(await found(student, 'raspored ispita jun'));
    expect((await exam()).slice(0, 2)).toEqual([items.exam, items.lectures]);

    await app.get(PrismaService).link.deleteMany({
      where: { connectionId: ours.connectionId, item: { key: 'exam' } },
    });

    const after = await exam();
    expect(after[0]).toBe(items.lectures);
    expect(after).not.toContain(items.exam);
    byWordsNext();
    expect(await exam()).toEqual([items.lectures]);
  });

  it('answers a file once however many of its pages match, with its best three', async () => {
    const student = await reader('collapse');

    const results = await found(student, 'protokol', 3);

    expect(ids(results)).toHaveLength(3);
    expect(new Set(ids(results)).size).toBe(3);
    expect(results[0]).toMatchObject({ itemId: items.book });
    expect(results[0].pages).toHaveLength(3);
  });

  it('searches a course by its slug, and answers one the user reads nothing of as not there', async () => {
    const student = await reader('course');
    const key = await keyOf(student);

    expect(
      ids(
        (await search(student, { q: 'mrežama', course: OURS }).expect(200)).body
          .results,
      )[0],
    ).toBe(items.networks);
    await search(student, { q: 'semafor', course: 'theirs' }).expect(404);
    expect(
      (await tool(key, { q: 'semafor', course: 'theirs' })).content[0].text,
    ).toContain('course not found');
  });

  // which courses `default` covers is course-search.spec's: here, that the
  // route takes `scope` (and `shown`) and cuts by the user's own modes
  it('searches by default the courses on My courses or in search, everything with `scope=all`', async () => {
    const student = await reader('modes');
    const results = async (query: Record<string, string>) =>
      ids(
        (await search(student, { q: 'mrežama', ...query }).expect(200)).body
          .results,
      );

    // everyone's course: the background, by default
    expect(await results({ scope: 'default' })).toEqual([]);
    expect(await results({ shown: 'true' })).toEqual([]);
    expect((await results({ scope: 'all' }))[0]).toBe(items.networks);
    expect((await results({}))[0]).toBe(items.networks);

    await http()
      .put(`/api/courses/${OURS}/mode`)
      .set('cookie', student)
      .send({ mode: 'search' })
      .expect(204);
    expect((await results({ scope: 'default' }))[0]).toBe(items.networks);
    expect((await results({ shown: 'true' }))[0]).toBe(items.networks);

    await search(student, { q: 'mrežama', scope: 'mine' }).expect(400);
  });

  it('answers the route and the tool alike, and checks what each is asked', async () => {
    const student = await reader('both');
    const key = await keyOf(student);

    const rest = await found(student, 'mrežama');
    const mcp = await tool(key, { q: 'mrežama' });
    expect(ids(rest)[0]).toBe(items.networks);
    expect(JSON.parse(mcp.content[0].text)).toEqual({ results: rest });

    await search(student, { q: 'a' }).expect(400);
    expect((await tool(key, { q: 'a' })).content[0].text).toContain(
      'Invalid parameters',
    );
  });

  it('counts calls per user, REST and MCP together, 20 a minute', async () => {
    const student = await reader('limit');
    const key = await keyOf(student);

    const first = await search(student, { q: 'semafor' }).expect(200);
    expect(first.headers['x-ratelimit-limit-search']).toBe('20');
    for (let i = 0; i < 18; i++)
      await search(student, { q: 'semafor' }).expect(200);
    expect((await tool(key, { q: 'semafor' })).isError).toBeUndefined();

    const over = await tool(key, { q: 'semafor' });
    expect(over.isError).toBe(true);
    expect(over.content[0].text).toContain('Too Many Requests');
    await search(student, { q: 'semafor' }).expect(429);
  });
});
