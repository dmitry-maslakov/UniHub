import { setTimeout } from 'node:timers/promises';
import { PluginName, type ContentHash } from '@app/kernel';
import { catalogOf, processor } from '../../../test/discovered-plugins.js';
import { sha256 } from '../../../test/sha256.js';
import { SearchUnavailableError } from './errors.js';
import { TextIndexUnavailableError } from './ports.js';
import {
  InMemoryTextIndex,
  RecordedSearchMetrics,
} from './processing.fakes.js';
import { SearchTextsQuery, type TextHit } from './queries.js';
import { SearchTexts } from './search-texts.js';

const lecture = sha256('%PDF lecture');
const notes = sha256('notes');
// the processors on
const plugins = catalogOf({
  processors: [
    processor('office-text', ['.pdf']),
    processor('plain-text', ['.txt']),
  ],
});
const processors = ['office-text', 'plain-text'];

const hit = (hash: ContentHash, ...pages: number[]): TextHit => ({
  hash,
  pages: pages.map((page) => ({
    processor: PluginName.parse('office-text'),
    version: 2,
    page,
    snippet: { text: `page ${page}`, highlights: [[0, 4]] },
  })),
  records: [],
});

// what a search looks through: these hashes, bytes and texts
const contents = (hashes: ContentHash[]) => ({
  hashes,
  contents: true,
  texts: true,
});

function searching(hits: TextHit[] = []) {
  const index = new InMemoryTextIndex();
  index.hits = hits;
  const metrics = new RecordedSearchMetrics();
  return {
    index,
    metrics,
    search: new SearchTexts(plugins, metrics, index),
  };
}

describe('SearchTexts', () => {
  afterEach(() => vi.restoreAllMocks());

  it('answers none among no hashes, without asking the index', async () => {
    const { index, search } = searching([hit(lecture, 1)]);

    expect(
      await search.execute(new SearchTextsQuery('semafor', contents([]), 10)),
    ).toEqual([]);
    expect(index.searched).toEqual([]);
  });

  it('answers none when asked for neither bytes nor texts, without asking the index', async () => {
    const { index, search } = searching([hit(lecture, 1)]);

    expect(
      await search.execute(
        new SearchTextsQuery(
          'semafor',
          { hashes: null, contents: false, texts: false },
          10,
        ),
      ),
    ).toEqual([]);
    expect(index.searched).toEqual([]);
  });

  // items' texts and names are no processor's
  it('looks through the names and texts with no processor on, and every hash for an admin', async () => {
    const index = new InMemoryTextIndex();
    const search = new SearchTexts(
      catalogOf({}),
      new RecordedSearchMetrics(),
      index,
    );
    const among = { hashes: null, contents: true, texts: true };

    await search.execute(new SearchTextsQuery('semafor', among, 10));

    expect(index.searched).toEqual([
      { text: 'semafor', among, processors: [], size: 10 },
    ]);
  });

  // a processor turned off keeps its texts in the index, out of sight
  it('asks the index for that many among the contents given, by the processors on, the words NFC', async () => {
    const { index, search } = searching();
    const hashes = [lecture, notes];

    await search.execute(
      new SearchTextsQuery('C\u030Cac\u030Cak', contents(hashes), 5),
    );

    expect(index.searched).toEqual([
      { text: 'Čačak', among: contents(hashes), processors, size: 5 },
    ]);
    expect(index.searched[0].among.hashes).toBe(hashes);
  });

  it('answers the contents as the index found them', async () => {
    const hits = [hit(notes, 4), hit(lecture, 3, 1)];
    const { search } = searching(hits);

    expect(
      await search.execute(
        new SearchTextsQuery('semafor', contents([lecture, notes]), 10),
      ),
    ).toEqual(hits);
  });

  it('answers an index away or stuck as search being unavailable', async () => {
    const { index, search } = searching();
    const away = new TextIndexUnavailableError('connect ECONNREFUSED');
    vi.spyOn(index, 'search').mockRejectedValue(away);

    const failed = search.execute(
      new SearchTextsQuery('semafor', contents([notes]), 10),
    );

    await expect(failed).rejects.toBeInstanceOf(SearchUnavailableError);
    await expect(failed).rejects.toMatchObject({
      kind: 'unavailable',
      reason: 'SEARCH_UNAVAILABLE',
      message: 'search is unavailable, try again later',
      cause: away,
    });
  });

  it('times each search in seconds, one that failed too', async () => {
    const { index, search, metrics } = searching([hit(notes, 1)]);
    const answered = index.search.bind(index);
    vi.spyOn(index, 'search')
      .mockImplementationOnce(async (query) => {
        await setTimeout(20);
        return answered(query);
      })
      .mockRejectedValueOnce(new TextIndexUnavailableError('ECONNREFUSED'));

    await search.execute(
      new SearchTextsQuery('semafor', contents([notes]), 10),
    );
    await expect(
      search.execute(new SearchTextsQuery('semafor', contents([notes]), 10)),
    ).rejects.toBeInstanceOf(SearchUnavailableError);

    expect(metrics.searches.map(({ outcome }) => outcome)).toEqual([
      'ok',
      'failed',
    ]);
    expect(metrics.searches[0].seconds).toBeGreaterThan(0.015);
    expect(metrics.searches[0].seconds).toBeLessThan(1);
  });

  it('lets any other failure through as it came', async () => {
    const { index, search } = searching();
    const bug = new Error('the number of terms exceeded the allowed maximum');
    vi.spyOn(index, 'search').mockRejectedValue(bug);

    await expect(
      search.execute(new SearchTextsQuery('semafor', contents([notes]), 10)),
    ).rejects.toBe(bug);
  });
});
