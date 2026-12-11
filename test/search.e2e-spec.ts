import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { QueryBus } from '@nestjs/cqrs';
import type { Queue } from 'bullmq';
import type { API, Client } from '@opensearch-project/opensearch';
import { PluginName } from '@app/kernel';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import { IndexText } from '../src/processing/application/index-text.js';
import {
  EmbedderUnavailableError,
  QueryEmbedder,
  Reranker,
  TextIndex,
} from '../src/processing/application/ports.js';
import { SearchTextsQuery } from '../src/processing/contracts.js';
import {
  manifestOf,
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
  indexName,
  pipelineName,
  recordsIndexName,
} from '../src/processing/infrastructure/search/text-index.mapping.js';
import { bootApp } from './app.js';
import { testEnv, testVectors } from './env.js';
import { FakeEmbedder } from './fake-models.js';
import { FakePluginsModule } from './fake-plugins.js';
import { sha256 } from './sha256.js';
import { sourceOf, type Source } from './sources.js';

// What OpenSearch makes of SearchTextsQuery: the query's bodies, by the
// words and the meaning (FakeEmbedder's) or by the words alone, their
// filter, collapse and highlight, the hybrid pipeline, how the answer is
// read back, and what of it the reranker gets. Which pages are shown of the
// chunks it answers, and the bodies' parts, are checked on their own
// (text-index.search.spec.ts), the rest of the query on fakes (SearchTexts).

const connector = 'search-test';
const index = indexName(testEnv.OPENSEARCH_INDEX_PREFIX, testVectors);
const records = recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX, testVectors);
const pipeline = pipelineName(testEnv.OPENSEARCH_INDEX_PREFIX);
const fakeText = PluginName.parse('fake-text');

// fake-text makes a page of each part between form feeds
const lecture = [
  'Семафори штите критичну секцију',
  'a page about nothing',
  '<script>semafor()</script> camelCaseName',
].join('\f');
const elsewhere = 'semafor, in a course nobody asked about';
const book = Array.from(
  { length: 12 },
  (_, i) => `mreža i opet mreža, strana ${i + 1}`,
).join('\f');
const exactWord = 'algoritmi i strukture podataka';
const typoWord = 'algoritmmi i strukture podataka';
const sheets = [1, 2, 3].map((n) => `mreža, list ${n}`);

describe('search', { timeout: 60_000 }, () => {
  let app: INestApplication;
  let source: Source;
  let opensearch: Client;

  // among the hashes of these contents (and of these texts' hashes, given
  // as they are)
  const search = (
    text: string,
    contents: string[],
    limit = 10,
    hashes: string[] = [],
  ) =>
    app.get(QueryBus).execute(
      new SearchTextsQuery(
        text,
        {
          hashes: [...contents.map(sha256), ...hashes.map((h) => h as never)],
          contents: true,
          texts: true,
        },
        limit,
      ),
    );
  // as when the query embedder is away: by the words alone
  const byWords = (text: string, contents: string[], hashes: string[] = []) => {
    vi.spyOn(app.get(QueryEmbedder), 'embed').mockRejectedValueOnce(
      new EmbedderUnavailableError('embedder.invalid: ENOTFOUND'),
    );
    return search(text, contents, 10, hashes);
  };
  // in whole once its manifest is there, and searchable once a search sees
  // it (realtime: false): a get finds it before the refresh does
  const searchable = (key: RepresentationKey) =>
    vi.waitFor(
      async () =>
        expect(
          (await opensearch.exists({ index, id: keyId(key), realtime: false }))
            .body,
        ).toBe(true),
      { timeout: 20_000, interval: 200 },
    );
  // a file a connection holds, named so, its bytes uploaded
  const upload = async (name: string, content: string) => {
    await source.send([
      { key: name, type: 'file', title: name, contentId: `${name}@1` },
    ]);
    await source.upload(`${name}@1`, content);
    await searchable({
      hash: sha256(content),
      processor: fakeText,
      version: 1,
    });
  };

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
    source = await sourceOf(app, {
      connector,
      owner: { type: 'group', id: 'all' },
    });
    opensearch = app.get(OPENSEARCH);
    await upload('lecture.txt', lecture);
    await upload('elsewhere.txt', elsewhere);
    await upload('book.txt', book);
    await upload('exact.txt', exactWord);
    await upload('typo.txt', typoWord);
    for (const [i, sheet] of sheets.entries())
      await upload(`sheet-${i}.txt`, sheet);
    // the reconcile at start may queue the texts other specs left, run
    // after these (job-ids.ts) but by the same worker
  }, 60_000);

  afterAll(() => app.close());
  afterEach(() => vi.restoreAllMocks());

  // a page none of whose words match, found by knn, gets a fragment too
  it('finds a word in any script among the contents named, and pages by their meaning, highlighted as text', async () => {
    const [found] = await search('semafor', [lecture]);

    expect(found.pages.map(({ page }) => page)).toEqual([3, 1, 2]);
    expect(found.pages[2].snippet).toEqual({
      text: 'a page about nothing',
      highlights: [],
    });
  });

  it('finds by the words alone without the embedder, their pages highlighted as text', async () => {
    expect(await byWords('semafor', [lecture])).toEqual([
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
  });

  it('finds a word with a typo, an exact match first, and an identifier only exactly', async () => {
    const both = [exactWord, typoWord];

    expect((await byWords('algoritmmi', both)).map(({ hash }) => hash)).toEqual(
      [typoWord, exactWord].map(sha256),
    );
    expect((await byWords('algoritmi', both)).map(({ hash }) => hash)).toEqual(
      [exactWord, typoWord].map(sha256),
    );
    expect(await byWords('camelCaseNme', [lecture])).toEqual([]);
    expect(await byWords('camelCaseName', [lecture])).not.toEqual([]);
  });

  // a fuzzy clause per word would pass OpenSearch's 1024 clauses for a long
  // query, which the API accepts up to 500 characters
  it('answers a paragraph of nearly 500 characters of distinct words', async () => {
    const paragraph = Array.from(
      { length: 70 },
      (_, i) =>
        `zq${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 10)]}wv`,
    ).join(' ');
    expect(paragraph.length).toBeGreaterThan(450);
    await expect(byWords(paragraph, [lecture])).resolves.toBeInstanceOf(Array);
    await expect(search(paragraph, [lecture])).resolves.toBeInstanceOf(Array);
  });

  // the hybrid query's raw scores come out far outside 0 to 1, a few huge
  // and negative, without the pipeline that normalizes them
  it('scores contents 0 to 1, through the hybrid pipeline', async () => {
    const asked = vi.spyOn(opensearch, 'search');

    expect(await search('mreža', [book, ...sheets, lecture])).not.toEqual([]);

    const [[request]] = asked.mock.calls;
    expect(request).toMatchObject({ search_pipeline: pipeline });
    const { body } = (await asked.mock.results[0].value) as API.Search_Response;
    expect(body.hits.hits).toHaveLength(5);
    for (const { _score } of body.hits.hits)
      expect(_score).toSatisfy((score) => score >= 0 && score <= 1);
  });

  // the text and the vector its own, in a content not named
  it('finds nothing of the contents not named, however well it matches', async () => {
    const found = await search(elsewhere, [lecture, book]);

    expect(found.map(({ hash }) => hash).toSorted()).toEqual(
      [lecture, book].map(sha256).toSorted(),
    );
    expect(await byWords(elsewhere, [lecture, book])).toEqual([
      expect.objectContaining({ hash: sha256(lecture) }),
    ]);
  });

  // its words only in the text of a processor that's off, still indexed
  it('finds nothing in the text of a processor that is off, by the words or the meaning', async () => {
    const off = {
      hash: sha256(lecture),
      processor: PluginName.parse('zz-off'),
      version: 1,
    };
    await app.get(PrismaService).representation.create({
      data: { ...off, parts: ['kvantna mehanika'] },
    });
    await app.get(IndexText).run(off);
    await searchable(off);

    expect(await byWords('kvantna', [lecture])).toEqual([]);
    // knn always has nearest ones: the lecture, by fake-text's pages alone
    const [{ pages }] = await search('kvantna', [lecture]);
    expect(new Set(pages.map(({ processor }) => processor))).toEqual(
      new Set([fakeText]),
    );
  });

  // as IndexRecord writes them: a name by the bytes it names, an item's
  // text by its own hash, with its vector, in the records' index
  it("finds records only of the hashes named, a name by its words with its content's pages, a text by its meaning too, once however many items it is of", async () => {
    const index = app.get(TextIndex);
    const embedder = new FakeEmbedder(testVectors.dimensions);
    const put = async ({ key, chunks }: RecordEntry, embedded = false) => {
      await index.putRecord(
        manifestOf({ key, chunks }),
        embedded
          ? await Promise.all(
              chunks.map(async (chunk) => ({
                ...chunk,
                vector: (await embedder.embed([chunk.text]))[0],
              })),
            )
          : chunks,
      );
      // written the first time, searchable after the next refresh
      await vi.waitFor(
        async () =>
          expect(
            (
              await opensearch.exists({
                index: records,
                id: refId(key),
                realtime: false,
              })
            ).body,
          ).toBe(true),
        { timeout: 20_000, interval: 200 },
      );
    };
    const post = 'Kolokvijum iz niti u petak';
    const postHash = sha256(`<p>${post}</p>`);
    await put(
      titleEntry(sha256(lecture), ['lecture.txt', 'raspored-semafora.txt']),
    );
    await put(textEntry(postHash, post), true);

    // the lecture's pages and its name, in one hit
    const [both, ...none] = await byWords('raspored semafor', [lecture]);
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
    // nor a name of bytes not named, nor one by meaning alone: knn finds
    // the text, never the name
    expect(await byWords('raspored', [elsewhere])).toEqual([]);
    expect(await search('kvantna mehanika', [], 10, [postHash])).toEqual([
      {
        hash: postHash,
        pages: [],
        records: [expect.objectContaining({ kind: 'text', record: postHash })],
      },
    ]);
    expect(await byWords(post, [elsewhere])).toEqual([]);
  });

  // past index.max_terms_count, OpenSearch refuses a terms query with a 400
  it('looks through more hashes than a terms query takes', async () => {
    const many = Array.from({ length: 120_000 }, (_, i) => `${i}`);

    expect(
      (await byWords('semafor', [lecture, ...many])).map(({ hash }) => hash),
    ).toEqual([sha256(lecture)]);
  });

  // OpenSearch marks its parts (camel, Case, Name) one by one
  it('highlights an identifier matched in parts as one', async () => {
    const [{ pages }] = await search('camelCaseName', [lecture]);

    expect(pages[0].snippet.highlights).toEqual([[27, 40]]);
  });

  it('answers a content once however many of its chunks match, with its best three', async () => {
    const found = await search('mreža', [book, ...sheets], 3);

    expect(found).toHaveLength(3);
    expect(new Set(found.map(({ hash }) => hash)).size).toBe(3);
    expect(found[0]).toMatchObject({ hash: sha256(book) });
    expect(found[0].pages).toHaveLength(3);
  });

  // in what order it puts them is SearchTexts' own (search-texts.spec.ts)
  it('has the reranker reorder the contents found, by their best snippets', async () => {
    const scores = vi.spyOn(app.get(Reranker), 'scores');
    // busy, as bootApp's is: in the index's order
    const found = await search('mreža', [book, ...sheets]);
    // the index's best last
    scores.mockImplementationOnce(async (_, texts) => texts.map((_, i) => i));

    expect(await search('mreža', [book, ...sheets])).toEqual(
      found.toReversed(),
    );
    expect(found).toHaveLength(4);
    expect(scores).toHaveBeenLastCalledWith(
      'mreža',
      found.map(({ pages }) => pages[0].snippet.text),
    );
  });

  it('puts the pipeline back when a search finds it gone, and finds all the same', async () => {
    await opensearch.searchPipeline.delete({ id: pipeline });

    expect(await search('semafor', [lecture])).toEqual([
      expect.objectContaining({ hash: sha256(lecture) }),
    ]);
    expect(
      (await opensearch.searchPipeline.get({ id: pipeline })).body,
    ).toHaveProperty(pipeline);
  });

  it('makes the index and the pipeline again when a search finds them gone, and finds nothing yet', async () => {
    // no job halfway through a text: it would find the index gone midway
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
      { timeout: 20_000, interval: 200 },
    );
    await opensearch.indices.delete({ index: [index, records] });
    await opensearch.searchPipeline.delete({ id: pipeline });

    expect(await search('semafor', [lecture])).toEqual([]);
    expect((await opensearch.indices.exists({ index })).body).toBe(true);
    expect((await opensearch.indices.exists({ index: records })).body).toBe(
      true,
    );
    expect(
      (await opensearch.searchPipeline.get({ id: pipeline })).body,
    ).toHaveProperty(pipeline);
  });
});
