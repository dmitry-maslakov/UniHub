import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { QueryBus } from '@nestjs/cqrs';
import type { Queue } from 'bullmq';
import type { Client } from '@opensearch-project/opensearch';
import { PluginName } from '@app/kernel';
import { topSlug } from '../src/catalog/contracts.js';
import { ALL_GROUP } from '../src/identity/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import { IndexText } from '../src/processing/application/index-text.js';
import { TextIndex } from '../src/processing/application/ports.js';
import { ReconcileIndex } from '../src/processing/application/reconcile-index.js';
import { SearchTextsQuery } from '../src/processing/contracts.js';
import {
  refId,
  textEntry,
  titleEntry,
  type RecordEntry,
} from '../src/processing/domain/records.js';
import {
  keyId,
  type RepresentationKey,
} from '../src/processing/domain/representation.js';
import { SEARCH_INDEX_QUEUE } from '../src/processing/infrastructure/search/search-index.queue.js';
import {
  GENERATION,
  indexBody,
  indexName,
  recordsIndexName,
} from '../src/processing/infrastructure/search/text-index.mapping.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { testEnv } from './env.js';
import { FakePluginsModule } from './fake-plugins.js';
import { sha256 } from './sha256.js';
import { noneForEveryone, sourceOf, type Source } from './sources.js';

// Search on OpenSearch, in three parts: the texts' and the records' way into
// the index and back in step with postgres; what the index answers a query
// (SearchTextsQuery, among the hashes named); and search as users get it,
// GET /api/search and the MCP tool, who finds what. The index's parts run
// last: they delete it.

const texts = indexName(testEnv.OPENSEARCH_INDEX_PREFIX);
const records = recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX);
const fakeText = PluginName.parse('fake-text');
// a connection nobody reads, for the index and the query on their own
const INDEXED = 'search-test';
// everyone's course and one only its owner reads, for the API
const API = 'search-api-test';
const OURS = topSlug(API, 'ours');

// what fake-text (version 1) makes of content: a part per form feed, and
// what fake-pdf does
const text = (content: string, version = 1, processor = 'fake-text') => ({
  hash: sha256(content),
  processor: PluginName.parse(processor),
  version,
});
// the ids of a text's manifest and of its chunks, one per page
const ids = (key: ReturnType<typeof text>, pages: number) => {
  const id = keyId(key);
  return [id, ...Array.from({ length: pages }, (_, i) => `${id}__${i + 1}__0`)];
};
const byId = (a: string, b: string) => a.localeCompare(b);

// fake-text makes a page of each part between form feeds
const lecture = [
  'Семафори штите критичну секцију',
  'a page about nothing',
  '<script>semafor()</script> camelCaseName',
].join('\f');
const exactWord = 'algoritmi i strukture podataka';
const typoWord = 'algoritmmi i strukture podataka';

interface Result {
  type: 'file' | 'member' | 'post';
  itemId: string;
  course: string | null;
  pages: { page: number }[];
  sameContentIn: string[];
}

// A job takes up to a second (its manifest waits for a refresh), and a
// reconcile, the one at start too, queues every text the specs before left
// in the index, behind a spec's own but taking the worker between them: a
// wait for one is given a minute.
const WAIT = { timeout: 60_000, interval: 200 };

describe('search', { timeout: 120_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId, agent } = accounts(() => app, mails);
  let opensearch: Client;
  let prisma: PrismaService;
  let indexed: Source;
  let ours: Source;
  let theirs: Source;
  // the API's items by their keys
  const items: Record<string, string> = {};

  // a document there in whole once its manifest is, and searchable:
  // realtime: false sees what a search does, a get finds it before the
  // refresh
  const exists = (index: string, id: string) =>
    vi.waitFor(
      async () =>
        expect(
          (await opensearch.exists({ index, id, realtime: false })).body,
        ).toBe(true),
      WAIT,
    );
  const searchable = (key: RepresentationKey) => exists(texts, keyId(key));
  const itemId = async (source: Source, key: string) =>
    (
      await prisma.link.findFirstOrThrow({
        where: { connectionId: source.connectionId, item: { key } },
        select: { itemId: true },
      })
    ).itemId;
  // a file a connection holds, named so, its bytes uploaded
  const upload = async (
    source: Source,
    key: string,
    content: string,
    parent?: string,
    title = key,
  ) => {
    await source.send([
      { key, parent, type: 'file', title, contentId: `${key}@1` },
    ]);
    return source.upload(`${key}@1`, content);
  };
  const remove = (source: Source, key: string) =>
    prisma.link.deleteMany({
      where: { connectionId: source.connectionId, item: { key } },
    });

  beforeAll(async () => {
    app = await bootApp({ mails, imports: [FakePluginsModule] });
    // the hub fetches its own keys over loopback to check a token
    await app.listen(0);
    opensearch = app.get(OPENSEARCH);
    prisma = app.get(PrismaService);
    await noneForEveryone(app);
    indexed = await sourceOf(app, {
      connector: INDEXED,
      owner: { type: 'user', id: 'search-e2e-nobody' },
    });
  }, 60_000);

  afterAll(() => app.close());

  describe('a query, among the contents named', () => {
    const search = (
      q: string,
      contents: string[],
      limit = 10,
      hashes: string[] = [],
    ) =>
      app.get(QueryBus).execute(
        new SearchTextsQuery(
          q,
          {
            hashes: [...contents.map(sha256), ...hashes.map((h) => h as never)],
            contents: true,
            texts: true,
          },
          limit,
        ),
      );

    beforeAll(async () => {
      for (const [key, content] of [
        ['lecture.txt', lecture],
        ['exact.txt', exactWord],
        ['typo.txt', typoWord],
      ]) {
        await upload(indexed, key, content);
        await searchable(text(content));
      }
    }, 60_000);

    it('finds a word in any script, its pages highlighted as text, an identifier as one', async () => {
      expect(await search('semafor', [lecture])).toEqual([
        {
          hash: sha256(lecture),
          pages: [
            {
              processor: fakeText,
              version: 1,
              page: 3,
              snippet: {
                text: '<script>semafor()</script> camelCaseName',
                highlights: [[8, 15]],
              },
            },
            {
              processor: fakeText,
              version: 1,
              page: 1,
              snippet: {
                text: 'Семафори штите критичну секцију',
                highlights: [[0, 8]],
              },
            },
          ],
          records: [],
        },
      ]);
      // OpenSearch marks its parts (camel, Case, Name) one by one
      const [{ pages }] = await search('camelCaseName', [lecture]);
      expect(pages[0].snippet.highlights).toEqual([[27, 40]]);
      // nothing of the contents not named, however well it matches
      expect(await search('semafor', [exactWord])).toEqual([]);
    });

    it('finds a word with a typo, an exact match first, and an identifier only exactly', async () => {
      const both = [exactWord, typoWord];

      expect(
        (await search('algoritmmi', both)).map(({ hash }) => hash),
      ).toEqual([typoWord, exactWord].map(sha256));
      expect((await search('algoritmi', both)).map(({ hash }) => hash)).toEqual(
        [exactWord, typoWord].map(sha256),
      );
      expect(await search('camelCaseNme', [lecture])).toEqual([]);
    });

    // a fuzzy clause per word would pass OpenSearch's 1024 clauses for a
    // long query, which the API accepts up to 500 characters; past
    // index.max_terms_count, it refuses a terms query with a 400
    it('answers a paragraph of nearly 500 distinct words, among more hashes than a terms query takes', async () => {
      const paragraph = Array.from(
        { length: 70 },
        (_, i) =>
          `zq${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 10)]}wv`,
      ).join(' ');
      expect(paragraph.length).toBeGreaterThan(450);
      await expect(search(paragraph, [lecture])).resolves.toBeInstanceOf(Array);

      const many = Array.from({ length: 120_000 }, (_, i) => `${i}`);
      expect(
        (await search('semafor', [lecture, ...many])).map(({ hash }) => hash),
      ).toEqual([sha256(lecture)]);
    });

    // its words only in the text of a processor that's off, still indexed
    it('finds nothing in the text of a processor that is off', async () => {
      const off = {
        hash: sha256(lecture),
        processor: PluginName.parse('zz-off'),
        version: 1,
      };
      await prisma.representation.create({
        data: { ...off, parts: ['kvantna mehanika'] },
      });
      await app.get(IndexText).run(off);
      await searchable(off);

      expect(await search('kvantna', [lecture])).toEqual([]);
    });

    // as IndexRecord writes them: a name by the bytes it names, an item's
    // text by its own hash, in the records' index
    it("finds records only of the hashes named, a name with its content's pages, a text by its own hash", async () => {
      const index = app.get(TextIndex);
      const put = async ({ key, chunks }: RecordEntry) => {
        await index.putRecord(key, chunks);
        await exists(records, refId(key));
      };
      const post = 'Kolokvijum iz niti u petak';
      const postHash = sha256(`<p>${post}</p>`);
      await put(
        titleEntry(sha256(lecture), ['lecture.txt', 'raspored-semafora.txt']),
      );
      await put(textEntry(postHash, post));

      const [both, ...none] = await search('raspored semafor', [lecture]);
      expect(none).toEqual([]);
      expect(both).toMatchObject({
        hash: sha256(lecture),
        pages: [expect.objectContaining({ page: 3 }), expect.anything()],
        records: [
          {
            kind: 'title',
            record: sha256(lecture),
            member: 'raspored-semafora.txt',
            snippet: {
              text: 'raspored-semafora.txt',
              // semafora is within a typo of semafor
              highlights: [
                [0, 8],
                [9, 17],
              ],
            },
          },
        ],
      });
      expect(await search('raspored', [exactWord])).toEqual([]);
      expect(await search('kolokvijum', [], 10, [postHash])).toEqual([
        {
          hash: postHash,
          pages: [],
          records: [
            expect.objectContaining({ kind: 'text', record: postHash }),
          ],
        },
      ]);
      expect(await search(post, [exactWord])).toEqual([]);
    });
  });

  // Each search counts against the user's limit, so each case has a user
  // of its own.
  describe('the route and the tool', () => {
    const search = (cookie: string, query: Record<string, string | number>) =>
      http().get('/api/search').query(query).set('cookie', cookie);
    const found = async (cookie: string, q: string, limit = 10) =>
      (await search(cookie, { q, limit }).expect(200)).body.results as Result[];
    const idsOf = (results: Result[]) => results.map((r) => r.itemId);
    const tool = (auth: Record<string, string>, args: object) =>
      http()
        .post('/api/mcp')
        .set('accept', 'application/json, text/event-stream')
        .set(auth)
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'search', arguments: args },
        })
        .expect(200)
        .then(
          (res) =>
            res.body.result as {
              isError?: boolean;
              content: { text: string }[];
            },
        );
    const file = async (source: Source, key: string, content: string) => {
      const hash = await upload(source, key, content, 'ours', `${key}.txt`);
      await searchable({
        hash: hash as never,
        processor: fakeText,
        version: 1,
      });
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
      await exists(records, refId({ kind: 'text', id: sha256(html) }));
      items[key] = await itemId(source, key);
    };
    // a user, signed in, and the same user's AI app, by an access token
    const reader = (name: string) => signUp(`${name}@search.test`);
    const agentOf = (name: string) => agent(`${name}@search.test`);
    const course = [{ key: 'ours', type: 'course', title: 'Ours' }];

    beforeAll(async () => {
      ours = await sourceOf(app, {
        connector: API,
        owner: { type: 'group', id: ALL_GROUP },
      });
      await reader('owner');
      theirs = await sourceOf(app, {
        connector: API,
        owner: { type: 'user', id: await userId('owner@search.test') },
      });
      await ours.send(course);
      await theirs.send(course);

      // the query itself, word for word, in a connection most users don't
      // read
      await file(theirs, 'secret', 'semafor tajna lozinka');
      await file(ours, 'os', 'semafor u operativnim sistemima');
      await file(ours, 'networks', 'potpuno drugi tekst o mrežama');
      const book = Array.from(
        { length: 12 },
        (_, i) => `protokol i opet protokol, strana ${i + 1}`,
      );
      await file(ours, 'book', book.join('\f'));
      for (const n of [1, 2, 3])
        await file(ours, `sheet-${n}`, `protokol, list ${n}`);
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
      // a file no processor takes, its name all there is to find
      await ours.send([
        {
          key: 'diagram',
          parent: 'ours',
          type: 'file',
          title: 'dijagram-stanja.png',
          contentId: 'diagram@1',
        },
      ]);
      const png = await ours.upload('diagram@1', '\x89PNG');
      await exists(records, refId({ kind: 'title', id: png as never }));
      items.diagram = await itemId(ours, 'diagram');
    }, 120_000);

    it("finds nothing of a connection the user doesn't read, however well it matches, and the user's own at once", async () => {
      const student = await reader('acl');

      const results = await found(student, 'semafor tajna lozinka');

      expect(idsOf(results)).toEqual([items.os]);
      expect(results[0]).toMatchObject({ course: OURS, sameContentIn: [] });

      // the same bytes in a connection of the user's own: the next search
      // finds them, a scope of its own
      const own = await sourceOf(app, {
        connector: API,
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

    it('finds a post the user reads by its text, none of another, through the route and the tool alike, each checking what it is asked', async () => {
      const student = await reader('posts');
      const key = await agentOf('posts');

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
      expect(idsOf(results)).not.toContain(items['their-post']);
      const mcp = await tool(key, { q: 'kolokvijum iz niti' });
      expect(JSON.parse(mcp.content[0].text)).toEqual({ results });

      await search(student, { q: 'a' }).expect(400);
      expect((await tool(key, { q: 'a' })).content[0].text).toContain(
        'Invalid parameters',
      );
    });

    it('searches files or posts only when asked', async () => {
      const student = await reader('kinds');
      const key = await agentOf('kinds');
      const kinds = (results: Result[]) => [
        ...new Set(results.map((r) => r.type)),
      ];

      // a post's word and a file's
      const q = 'kolokvijum semafor';
      const posted = (await search(student, { q, type: 'posts' }).expect(200))
        .body.results as Result[];
      const filed = (await search(student, { q, type: 'files' }).expect(200))
        .body.results as Result[];
      expect(kinds(posted)).toEqual(['post']);
      expect(kinds(filed)).toEqual(['file']);
      const mcp = await tool(key, { q, type: 'posts' });
      expect(JSON.parse(mcp.content[0].text)).toEqual({ results: posted });
      await search(student, { q: 'semafor', type: 'folders' }).expect(400);
    });

    it('finds a file with no text by its name, and nothing of a removed item from then on', async () => {
      const student = await reader('names');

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

      await remove(ours, 'ours-post');

      expect(await found(student, 'kolokvijum')).toEqual([]);
    });

    it('answers a file once however many of its pages match, with its best three', async () => {
      const student = await reader('collapse');

      const results = await found(student, 'protokol', 3);

      expect(idsOf(results)).toHaveLength(3);
      expect(new Set(idsOf(results)).size).toBe(3);
      expect(results[0]).toMatchObject({ itemId: items.book });
      expect(results[0].pages).toHaveLength(3);
    });

    it('searches a course by its slug, and answers one the user reads nothing of as not there', async () => {
      const student = await reader('course');
      const key = await agentOf('course');

      expect(
        idsOf(
          (await search(student, { q: 'mrežama', course: OURS }).expect(200))
            .body.results,
        )[0],
      ).toBe(items.networks);
      await search(student, {
        q: 'semafor',
        course: topSlug(API, 'theirs'),
      }).expect(404);
      expect(
        (await tool(key, { q: 'semafor', course: topSlug(API, 'theirs') }))
          .content[0].text,
      ).toContain('course not found');
    });

    // which courses `default` covers is course-search.spec's: here, that
    // the route takes `scope` and cuts by the user's own modes
    it('searches by default the courses on My courses or in search, everything with `scope=all`', async () => {
      const student = await reader('modes');
      const results = async (query: Record<string, string>) =>
        idsOf(
          (await search(student, { q: 'mrežama', ...query }).expect(200)).body
            .results,
        );

      // everyone's course: the background, by default
      expect(await results({ scope: 'default' })).toEqual([]);
      expect((await results({ scope: 'all' }))[0]).toBe(items.networks);
      expect((await results({}))[0]).toBe(items.networks);

      await http()
        .put(`/api/courses/${OURS}/mode`)
        .set('cookie', student)
        .send({ mode: 'search' })
        .expect(204);
      expect((await results({ scope: 'default' }))[0]).toBe(items.networks);

      await search(student, { q: 'mrežama', scope: 'mine' }).expect(400);
    });

    it('counts calls per user, REST and MCP together, 20 a minute', async () => {
      const student = await reader('limit');
      const key = await agentOf('limit');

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

  describe('the index', () => {
    const notes = 'search index: page one\fpage two';
    const chapters = Array.from(
      { length: 250 },
      (_, i) => `chapter ${i + 1}`,
    ).join('\f');
    const scan = '%PDF search index: a scan, no text';

    // the ids of the documents some content's texts have in the index, not
    // the records naming it
    const documents = async (hash: string) => {
      const { body } = await opensearch.search({
        index: texts,
        body: {
          size: 1_000,
          query: {
            bool: {
              filter: [{ term: { hash } }],
              must_not: [{ exists: { field: 'kind' } }],
            },
          },
          _source: false,
        },
      });
      return body.hits.hits.map(({ _id }) => _id!).toSorted(byId);
    };
    const inIndex = (hash: string, expected: string[]) =>
      vi.waitFor(
        async () =>
          expect(await documents(hash)).toEqual(expected.toSorted(byId)),
        WAIT,
      );
    // No job halfway through a text when the index is deleted: it would
    // find the index gone mid-request (503) and wait that out as an outage.
    const deleteIndices = async (index: string[]) => {
      const queue = app.get<Queue>(getQueueToken(SEARCH_INDEX_QUEUE));
      await vi.waitFor(
        async () =>
          expect(
            await queue.getJobCountByTypes(
              'active',
              'wait',
              'prioritized',
              'delayed',
            ),
          ).toBe(0),
        WAIT,
      );
      await opensearch.indices.delete({ index }, { ignore: [404] });
    };
    // a record's documents, by id, with what they hold
    const record = async (kind: string, id: string) => {
      const { body } = await opensearch.search({
        index: records,
        body: {
          size: 1_000,
          query: {
            bool: { filter: [{ term: { kind } }, { term: { record: id } }] },
          },
        },
      });
      return Object.fromEntries(
        body.hits.hits.map(({ _id, _source }) => [_id, _source]),
      );
    };
    const recorded = (kind: string, id: string, expected: object) =>
      vi.waitFor(
        async () => expect(await record(kind, id)).toEqual(expected),
        WAIT,
      );
    // an item and its text, as a connector sends it
    const post = (key: string, html: string) =>
      indexed.send([{ key, type: 'post', title: 'Notice', text: html }]);

    it('writes a text as a document per chunk and a manifest, past what a bulk request takes, and the manifest alone of none', async () => {
      await upload(indexed, 'notes.txt', notes);
      await upload(indexed, 'chapters.txt', chapters);
      await upload(indexed, 'scan.pdf', scan);

      await inIndex(sha256(notes), ids(text(notes), 2));
      const { body } = await opensearch.get({
        index: texts,
        id: keyId(text(notes)),
      });
      expect(body._source).toEqual({ ...text(notes), chunks: 2 });
      await inIndex(sha256(chapters), ids(text(chapters), 250));
      await inIndex(sha256(scan), ids(text(scan, 1, 'fake-pdf'), 0));
    });

    it('puts the index back in step: older versions, lost texts and texts postgres no longer has', async () => {
      await prisma.representation.create({
        data: { ...text(notes, 2), parts: ['page one, again'] },
      });
      await opensearch.deleteByQuery({
        index: texts,
        refresh: true,
        body: { query: { term: { hash: sha256(scan) } } },
      });
      // its link gone too, or the processors' reconcile would make it again
      await remove(indexed, 'chapters.txt');
      await prisma.representation.delete({
        where: { hash_processor_version: text(chapters) },
      });

      expect(await app.get(ReconcileIndex).run()).toBeGreaterThanOrEqual(3);

      await inIndex(sha256(notes), ids(text(notes, 2), 1));
      await inIndex(sha256(scan), ids(text(scan, 1, 'fake-pdf'), 0));
      await inIndex(sha256(chapters), []);
    });

    // a text is one for its hash: an edit is another text, and the one no
    // link names any longer goes at the next reconcile
    it("writes an item's text and title by its hash as it's first named, and takes them out once no link names it", async () => {
      const html = '<p>search index: a post</p>';
      const hash = sha256(html);
      await post('notice', html);

      await recorded('text', hash, {
        [`text__${hash}`]: expect.objectContaining({ kind: 'text', chunks: 1 }),
        [`text__${hash}__0`]: {
          kind: 'text',
          record: hash,
          fingerprint: expect.any(String),
          hash,
          chunk: 0,
          text: 'search index: a post',
        },
      });
      await recorded('title', hash, {
        [`title__${hash}`]: expect.objectContaining({ chunks: 1 }),
        [`title__${hash}__0`]: expect.objectContaining({
          kind: 'title',
          hash,
          text: 'Notice',
          member: 'Notice',
        }),
      });

      const edited = '<p>search index: the post, edited</p>';
      await post('notice', edited);
      await recorded('text', sha256(edited), {
        [`text__${sha256(edited)}`]: expect.anything(),
        [`text__${sha256(edited)}__0`]: expect.objectContaining({
          text: 'search index: the post, edited',
        }),
      });

      await remove(indexed, 'notice');
      await app.get(ReconcileIndex).run();
      await recorded('text', hash, {});
      await recorded('text', sha256(edited), {});
      await recorded('title', hash, {});
    });

    // the tree's after the processors' and the unpacker's jobs
    it("writes the bytes' names once they're stored, and their tree's members' paths, and puts the records back in step", async () => {
      const bundle = JSON.stringify({ 'lab/main.txt': 'int main' });
      const tree = sha256(bundle);
      await upload(indexed, 'labs.bundle', bundle);

      await recorded('title', tree, {
        [`title__${tree}`]: expect.objectContaining({ chunks: 1 }),
        [`title__${tree}__0`]: {
          kind: 'title',
          record: tree,
          fingerprint: expect.any(String),
          hash: tree,
          chunk: 0,
          text: 'labs.bundle',
          member: 'labs.bundle',
        },
      });
      await recorded('tree', tree, {
        [`tree__${tree}`]: expect.objectContaining({
          fingerprint: 'fake-bundle__1__1',
          chunks: 1,
        }),
        [`tree__${tree}__0`]: expect.objectContaining({
          hash: sha256('int main'),
          text: 'lab/main.txt',
          member: 'lab/main.txt',
        }),
      });

      // a record lost, one made from what changed since, one of nothing
      // postgres has
      await post('kept', 'search index: a post kept');
      const kept = sha256('search index: a post kept');
      await recorded('text', kept, {
        [`text__${kept}`]: expect.anything(),
        [`text__${kept}__0`]: expect.anything(),
      });
      await opensearch.deleteByQuery({
        index: records,
        refresh: true,
        body: { query: { term: { record: kept } } },
      });
      await opensearch.index({
        index: records,
        id: `tree__${tree}`,
        body: { kind: 'tree', record: tree, fingerprint: 'before', chunks: 0 },
      });
      const gone = sha256('gone');
      await opensearch.index({
        index: records,
        id: `text__${gone}`,
        body: { kind: 'text', record: gone, fingerprint: 'x', chunks: 0 },
        refresh: true,
      });

      expect(await app.get(ReconcileIndex).run()).toBeGreaterThanOrEqual(3);

      await recorded('text', kept, {
        [`text__${kept}`]: expect.anything(),
        [`text__${kept}__0`]: expect.anything(),
      });
      await recorded('tree', tree, {
        [`tree__${tree}`]: expect.objectContaining({
          fingerprint: 'fake-bundle__1__1',
        }),
        [`tree__${tree}__0`]: expect.anything(),
      });
      await recorded('text', gone, {});

      await remove(indexed, 'labs.bundle');
      await app.get(ReconcileIndex).run();
      await recorded('title', tree, {});
      await recorded('tree', tree, {});
    });

    // fields added need no new generation: the texts in it are kept
    it("gives an index this generation made before the records' fields those fields", async () => {
      await deleteIndices([texts]);
      const body = indexBody();
      const { kind, record, fingerprint, member, ...before } =
        body.mappings.properties;
      await opensearch.indices.create({
        index: texts,
        body: { ...body, mappings: { ...body.mappings, properties: before } },
      });
      await opensearch.index({
        index: texts,
        id: 'kept',
        body: { ...text(notes, 2), chunks: 0 },
        refresh: true,
      });

      await app.get(TextIndex).ensure();

      const { body: mapping } = await opensearch.indices.getMapping({
        index: texts,
      });
      expect(mapping[texts].mappings.properties).toMatchObject({
        kind,
        record,
        fingerprint,
        member,
      });
      expect((await opensearch.exists({ index: texts, id: 'kept' })).body).toBe(
        true,
      );
    });

    it('finds nothing while the indices are gone, and makes them again and fills them anew at a reconcile', async () => {
      const again = () =>
        app
          .get(QueryBus)
          .execute(
            new SearchTextsQuery(
              'again',
              { hashes: [sha256(notes)], contents: true, texts: true },
              10,
            ),
          );
      await deleteIndices([texts, records]);

      expect(await again()).toEqual([]);
      await app.get(ReconcileIndex).run();

      await inIndex(sha256(notes), ids(text(notes, 2), 1));
      const { body } = await opensearch.indices.getMapping({ index: texts });
      expect(body[texts].mappings._meta).toEqual({ generation: GENERATION });
      expect((await opensearch.indices.exists({ index: records })).body).toBe(
        true,
      );
      await vi.waitFor(async () => expect(await again()).not.toEqual([]), WAIT);
    });
  });
});
