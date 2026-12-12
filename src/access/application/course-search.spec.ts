import { PluginName, type ContentHash } from '@app/kernel';
import { FakeBus } from '../../../test/fake-bus.js';
import { sha256 } from '../../../test/sha256.js';
import {
  ListFindingsQuery,
  VisibleHashesQuery,
  type FindingDto,
} from '../../catalog/contracts.js';
import {
  ListContainedQuery,
  ListContainersQuery,
  SearchTextsQuery,
  type ContainedMember,
  type RecordMatch,
  type TextHit,
} from '../../processing/contracts.js';
import {
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  type CoursePlacement,
} from '../../connections/contracts.js';
import { CourseSearch } from './course-search.js';
import { NotReadableError } from './errors.js';
import type { Readable } from './readable.js';
import { AccessScope, type AccessScopes } from './scope.js';
import { searchRequest } from './search-request.js';
import { VisibleHashCache, VisibleHashes } from './visible-hashes.js';

const processor = PluginName.parse('office-text');
const slides = sha256('%PDF slides');
const notes = sha256('notes');
const labs = sha256('labs.zip');
const code = sha256('int main;');
const exam = sha256('<p>Exam on Monday</p>');
const at = new Date('2026-12-01T09:00:00Z');
const os = { slug: 't~osososososososos', name: 'Operativni sistemi' };

// ana's own connection, and two of her groups'
const scopeOf = ({
  admin = false,
  banned = false,
}: { admin?: boolean; banned?: boolean } = {}) =>
  banned
    ? AccessScope.banned('ana', at)
    : AccessScope.of({
        userId: 'ana',
        admin,
        connections: [
          {
            id: 'mine',
            ownerType: 'user',
            status: 'active',
            expiresAt: null,
            epoch: 1,
          },
          {
            id: 't~wikiwikiwikiwiki',
            ownerType: 'group',
            status: 'active',
            expiresAt: null,
            epoch: 1,
          },
          {
            id: 'site',
            ownerType: 'group',
            status: 'active',
            expiresAt: null,
            epoch: 1,
          },
        ],
        sets: [],
        at,
      });

const finding = (
  itemId: string,
  fields: Partial<FindingDto> = {},
): FindingDto => ({
  linkId: `link-${itemId}`,
  itemId,
  type: 'file',
  title: `${itemId}.pdf`,
  url: null,
  publishedAt: null,
  contentHash: null,
  textHash: null,
  rootId: 'os-root',
  course: os,
  ...fields,
});
// ana's links, in catalog's order: her own first; the slides in two items
const findings: FindingDto[] = [
  finding('s1', { contentHash: slides, title: 'l1.pdf' }),
  // in a course of her own
  finding('n1', {
    contentHash: notes,
    title: 'notes.txt',
    rootId: 'notes-root',
    course: { slug: 't~notesnotesnotesn', name: 'Notes' },
  }),
  finding('z1', { contentHash: labs, title: 'labs.zip' }),
  finding('s2', {
    contentHash: slides,
    title: 'Lecture 1.pdf',
    rootId: null,
    course: null,
  }),
  finding('p1', {
    type: 'announcement',
    title: 'Exam',
    url: 'https://portal.example/p1',
    textHash: exam,
  }),
];
const contained: ContainedMember[] = [
  { container: labs, path: 'lab/main.c', hash: code },
];

const snippet = (text: string) => ({ text, highlights: [] });
const page = (n: number) => ({
  processor,
  version: 2,
  page: n,
  snippet: { text: `page ${n}`, highlights: [[0, 4]] as [number, number][] },
});
const hit = (hash: ContentHash, ...records: RecordMatch[]): TextHit => ({
  hash,
  pages: [page(1)],
  records,
});
const byRecords = (hash: ContentHash, ...records: RecordMatch[]): TextHit => ({
  hash,
  pages: [],
  records,
});
const match = (
  kind: RecordMatch['kind'],
  record: string,
  member: string | null = null,
): RecordMatch => ({
  kind,
  record,
  member,
  snippet: snippet(member ?? record),
});

class InMemoryCache extends VisibleHashCache {
  async get() {
    return null;
  }
  async put() {}
}

// the index finds what a spec says, catalog holds ana's links above
function searching(
  found: TextHit[] = [hit(notes)],
  {
    scope = scopeOf(),
    named = { ...os, rootIds: ['os-root'] } as {
      slug: string;
      name: string;
      rootIds: string[];
    } | null,
    placements = [] as CoursePlacement[],
  } = {},
) {
  const queries = new FakeBus([
    [CourseSettingsOfQuery, () => []],
    [CoursePlacementsOfQuery, () => placements],
    [
      VisibleHashesQuery,
      ({ options }: VisibleHashesQuery) =>
        options.rootIds ? [notes, labs] : [slides, notes, labs, exam],
    ],
    [
      ListContainedQuery,
      ({ hashes }: ListContainedQuery) =>
        contained.filter(({ container }) => hashes.includes(container)),
    ],
    [SearchTextsQuery, () => found],
    [
      ListContainersQuery,
      ({ hashes }: ListContainersQuery) =>
        contained.filter(({ hash }) => hashes.includes(hash)),
    ],
    [
      ListFindingsQuery,
      ({ hashes }: ListFindingsQuery) =>
        findings.filter(
          ({ contentHash, textHash }) =>
            hashes.includes(contentHash!) || hashes.includes(textHash!),
        ),
    ],
  ]);
  const scopes = { of: async () => scope } as unknown as AccessScopes;
  // the courses she reads, as she sees them: the one named, if any
  const named_: { scope: AccessScope; slug: string }[] = [];
  // her courses, as grouping.ts gives them their modes; her notes are
  // placed in os
  const coursesIn = vi.fn(async () => ({
    courses: [
      {
        ...os,
        mode: 'main',
        tops: [{ itemId: 'os-root' }, { itemId: 'notes-root' }],
      },
      {
        slug: 'net',
        name: 'Networks',
        mode: 'search',
        tops: [{ itemId: 'net-root' }, { itemId: 'net-2' }],
      },
      {
        slug: 't~wikiwikiwikiwiki',
        name: 'Wiki',
        mode: 'background',
        tops: [{ itemId: 'wiki-root' }],
      },
    ],
  }));
  const readable = {
    courseIn: async (of: AccessScope, slug: string) => {
      named_.push({ scope: of, slug });
      if (of.readsNothing || !named || named.slug !== slug)
        throw new NotReadableError('course');
      return { rootIds: named.rootIds };
    },
    coursesIn,
  } as unknown as Readable;
  return {
    queries,
    coursesIn,
    named: named_,
    search: new CourseSearch(
      queries.queries,
      scopes,
      new VisibleHashes(queries.queries, new InMemoryCache()),
      readable,
    ),
  };
}

const request = (fields: object) => searchRequest.parse(fields);
const sentOf = <T extends object>(
  queries: FakeBus,
  kind: new (...args: never[]) => T,
) => queries.sent.filter((q): q is T => q instanceof kind);

describe('CourseSearch', () => {
  it("asks the index among the hashes ana reads alone: her links' bytes and texts, and their archives' members with a text", async () => {
    const { queries, search } = searching();

    await search.search('ana', request({ q: 'semafor', limit: 5 }));

    const scope = scopeOf();
    expect(sentOf(queries, VisibleHashesQuery)).toEqual([
      new VisibleHashesQuery(scope.links(), { texts: true }),
    ]);
    expect(sentOf(queries, SearchTextsQuery)).toEqual([
      new SearchTextsQuery(
        'semafor',
        {
          hashes: [slides, notes, labs, exam, code],
          contents: true,
          texts: true,
        },
        5,
      ),
    ]);
    expect(sentOf(queries, ListFindingsQuery)[0].scope).toEqual(scope.links());
  });

  it('asks for the files or the posts alone, by type', async () => {
    const { queries, search } = searching([]);

    await search.search('ana', request({ q: 'semafor', type: 'files' }));
    await search.search('ana', request({ q: 'semafor', type: 'posts' }));

    expect(
      sentOf(queries, SearchTextsQuery).map(({ among }) => [
        among.contents,
        among.texts,
      ]),
    ).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it('asks the index among every hash for an admin, and nothing for a ban', async () => {
    const admin = searching([], { scope: scopeOf({ admin: true }) });
    await admin.search.search('ana', request({ q: 'semafor' }));
    expect(sentOf(admin.queries, SearchTextsQuery)[0].among.hashes).toBeNull();
    expect(sentOf(admin.queries, VisibleHashesQuery)).toEqual([]);

    const banned = searching([hit(notes)], {
      scope: scopeOf({ banned: true }),
    });
    expect(
      await banned.search.search('ana', request({ q: 'semafor' })),
    ).toEqual({ results: [] });
    expect(sentOf(banned.queries, SearchTextsQuery)).toEqual([]);
  });

  it('shows bytes found by their text as her first link holding them, with the other items that hold them', async () => {
    const { search } = searching([hit(slides)]);

    expect(await search.search('ana', request({ q: 'semafor' }))).toEqual({
      results: [
        {
          type: 'file',
          itemId: 's1',
          name: 'l1.pdf',
          member: null,
          course: 't~osososososososos',
          courseName: 'Operativni sistemi',
          pages: [{ page: 1, processor, snippet: page(1).snippet }],
          matchedName: null,
          sameContentIn: ['s2'],
        },
      ],
    });
  });

  // the names are everyone's who holds the bytes: one of another reader's
  // is never shown, nor finds the bytes by itself
  it('shows the link whose name matched, and no name a link of hers does not give', async () => {
    const { search } = searching([
      byRecords(slides, match('title', slides, 'Lecture 1.pdf')),
      byRecords(notes, match('title', notes, "someone else's notes.txt")),
      hit(labs, match('title', labs, 'secret name.zip')),
    ]);

    const { results } = await search.search('ana', request({ q: 'lecture' }));

    expect(results).toEqual([
      expect.objectContaining({
        itemId: 's2',
        name: 'Lecture 1.pdf',
        course: null,
        courseName: null,
        matchedName: snippet('Lecture 1.pdf'),
        sameContentIn: ['s1'],
      }),
      expect.objectContaining({ itemId: 'z1', matchedName: null }),
    ]);
  });

  it('shows a member found by its path or by its text in the archive of hers that holds it', async () => {
    const { search } = searching([
      byRecords(code, match('tree', labs, 'lab/main.c')),
    ]);
    const byPath = await search.search('ana', request({ q: 'main' }));
    const byText = await searching([hit(code)]).search.search(
      'ana',
      request({ q: 'main' }),
    );

    expect(byPath.results).toEqual([
      expect.objectContaining({
        type: 'member',
        itemId: 'z1',
        name: 'labs.zip',
        member: 'lab/main.c',
        matchedName: snippet('lab/main.c'),
      }),
    ]);
    expect(byText.results).toEqual([
      expect.objectContaining({
        type: 'member',
        itemId: 'z1',
        member: 'lab/main.c',
        matchedName: null,
        pages: [expect.objectContaining({ page: 1 })],
      }),
    ]);
  });

  it("shows an item's text found as her first link naming it", async () => {
    const { search } = searching([byRecords(exam, match('text', exam))]);

    expect(await search.search('ana', request({ q: 'exam' }))).toEqual({
      results: [
        {
          type: 'post',
          itemId: 'p1',
          kind: 'announcement',
          title: 'Exam',
          url: 'https://portal.example/p1',
          publishedAt: null,
          course: 't~osososososososos',
          courseName: 'Operativni sistemi',
          snippet: snippet(exam),
        },
      ],
    });
  });

  // an announcement with no bytes is found by its title, keyed by its
  // text's hash; found by its words too, it is shown once
  it('shows an item found by its title as her link naming it under that title, once, and no title a link of hers does not give', async () => {
    const { search } = searching([
      byRecords(exam, match('title', exam, 'Exam'), match('text', exam)),
      byRecords(exam, match('title', exam, 'Ispit')),
    ]);

    expect(await search.search('ana', request({ q: 'exam' }))).toEqual({
      results: [
        {
          type: 'post',
          itemId: 'p1',
          kind: 'announcement',
          title: 'Exam',
          url: 'https://portal.example/p1',
          publishedAt: null,
          course: 't~osososososososos',
          courseName: 'Operativni sistemi',
          snippet: snippet('Exam'),
        },
      ],
    });
  });

  // the index looks through titles for either: one of what she didn't ask
  // for goes
  it('shows the files or the posts alone, by type, whatever title matched', async () => {
    const found = [
      byRecords(notes, match('title', notes, 'notes.txt')),
      byRecords(exam, match('title', exam, 'Exam')),
    ];
    const { search } = searching(found);

    const shown = async (type: 'files' | 'posts') =>
      (await search.search('ana', request({ q: 'xy', type }))).results.map(
        (r) => r.itemId,
      );

    expect(await shown('files')).toEqual(['n1']);
    expect(await shown('posts')).toEqual(['p1']);
  });

  // a link gone since the hashes were kept: what's found is shown by the
  // links she reads now
  it('leaves out what no link of hers holds', async () => {
    const { search } = searching([hit(sha256('gone')), hit(notes)]);

    const { results } = await search.search('ana', request({ q: 'xy' }));

    expect(results.map((r) => r.itemId)).toEqual(['n1']);
  });

  it('cuts the results to the limit', async () => {
    const { search } = searching([
      hit(slides),
      hit(notes),
      byRecords(exam, match('text', exam)),
    ]);

    const { results } = await search.search(
      'ana',
      request({ q: 'xy', limit: 2 }),
    );

    expect(results.map((r) => r.itemId)).toEqual(['s1', 'n1']);
  });

  it('searches a course by its top items alone, shown by her links under them', async () => {
    const { queries, search, named } = searching([hit(notes)]);

    await search.search(
      'ana',
      request({ q: 'semafor', course: 't~osososososososos' }),
    );

    const links = scopeOf().links();
    expect(named.map(({ slug }) => slug)).toEqual(['t~osososososososos']);
    expect(sentOf(queries, VisibleHashesQuery)).toEqual([
      new VisibleHashesQuery(links, { texts: true, rootIds: ['os-root'] }),
    ]);
    expect(sentOf(queries, SearchTextsQuery)[0].among.hashes).toEqual([
      notes,
      labs,
      code,
    ]);
    expect(sentOf(queries, ListFindingsQuery)[0].options).toEqual({
      rootIds: ['os-root'],
    });
  });

  it('answers a course she reads nothing of as one not there', async () => {
    const { queries, search } = searching([hit(notes)], { named: null });

    await expect(
      search.search(
        'ana',
        request({ q: 'semafor', course: 't~nopenopenopenope' }),
      ),
    ).rejects.toEqual(new NotReadableError('course'));
    await expect(
      searching([], { scope: scopeOf({ banned: true }) }).search.search(
        'ana',
        request({ q: 'semafor', course: 't~osososososososos' }),
      ),
    ).rejects.toBeInstanceOf(NotReadableError);
    expect(sentOf(queries, SearchTextsQuery)).toEqual([]);
  });

  // the web app's: the courses on My courses and in search, cut before
  // anything is ranked
  it('searches by default the courses she keeps on My courses or in search alone', async () => {
    const { queries, search } = searching([hit(notes)]);

    await search.search('ana', {
      ...request({ q: 'semafor' }),
      scope: 'default',
    });

    const rootIds = ['os-root', 'notes-root', 'net-root', 'net-2'];
    expect(sentOf(queries, VisibleHashesQuery)).toEqual([
      new VisibleHashesQuery(scopeOf().links(), { texts: true, rootIds }),
    ]);
    expect(sentOf(queries, SearchTextsQuery)[0].among.hashes).toEqual([
      notes,
      labs,
      code,
    ]);
    expect(sentOf(queries, ListFindingsQuery)[0]).toMatchObject({
      scope: scopeOf().links(),
      options: { rootIds },
    });
  });

  it('searches a course named whatever its mode, and everything she reads when told so', async () => {
    const all = searching([hit(notes)]);
    await all.search.search('ana', {
      ...request({ q: 'semafor' }),
      scope: 'all',
    });
    expect(sentOf(all.queries, ListFindingsQuery)[0].options).toEqual({
      rootIds: undefined,
    });

    const one = searching([hit(notes)], {
      named: {
        slug: 't~wikiwikiwikiwiki',
        name: 'Wiki',
        rootIds: ['wiki-root'],
      },
    });
    await one.search.search('ana', {
      ...request({ q: 'semafor', course: 't~wikiwikiwikiwiki' }),
      scope: 'default',
    });
    expect(sentOf(one.queries, ListFindingsQuery)[0].options).toEqual({
      rootIds: ['wiki-root'],
    });
  });

  // an admin looks through every hash, but not by default: there the
  // hashes of her courses are listed, as anyone's
  it("lists an admin's hashes for the courses she searches by default", async () => {
    const { queries, search } = searching([hit(notes)], {
      scope: scopeOf({ admin: true }),
    });

    await search.search('ana', {
      ...request({ q: 'semafor' }),
      scope: 'default',
    });

    expect(sentOf(queries, VisibleHashesQuery)).toEqual([
      new VisibleHashesQuery(
        { all: true, viewer: 'ana' },
        {
          texts: true,
          rootIds: ['os-root', 'notes-root', 'net-root', 'net-2'],
        },
      ),
    ]);
    expect(sentOf(queries, SearchTextsQuery)[0].among.hashes).toEqual([
      notes,
      labs,
      code,
    ]);
  });

  it('names what she finds in a course she placed in another by that one', async () => {
    const results = async (placements: CoursePlacement[]) =>
      (
        await searching([hit(notes)], { placements }).search.search(
          'ana',
          request({ q: 'notes' }),
        )
      ).results.map((r) => [r.itemId, r.course, r.courseName]);

    expect(await results([])).toEqual([['n1', 't~notesnotesnotesn', 'Notes']]);
    expect(
      await results([
        {
          space: 'p:1',
          key: 'notes',
          into: { space: 'canvas', key: 't~osososososososos' },
          year: null,
        },
      ]),
    ).toEqual([['n1', 't~osososososososos', 'Operativni sistemi']]);
  });

  it('works out her courses and asks for her placements once a search', async () => {
    const { queries, coursesIn, search } = searching([hit(notes)], {
      placements: [
        {
          space: 'p:1',
          key: 'notes',
          into: { space: 'canvas', key: 't~osososososososos' },
          year: null,
        },
      ],
    });

    await search.search('ana', {
      ...request({ q: 'notes' }),
      scope: 'default',
    });

    expect(coursesIn).toHaveBeenCalledTimes(1);
    expect(sentOf(queries, CoursePlacementsOfQuery)).toHaveLength(1);
  });
});
