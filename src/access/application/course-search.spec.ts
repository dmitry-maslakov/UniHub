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
} from '../../connections/contracts.js';
import { CourseSearch } from './course-search.js';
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

// ana's own connection
const scope = AccessScope.of({
  userId: 'ana',
  admin: false,
  connections: [
    {
      id: 'mine',
      ownerType: 'user',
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
function searching(found: TextHit[]) {
  const queries = new FakeBus([
    [CourseSettingsOfQuery, () => []],
    [CoursePlacementsOfQuery, () => []],
    [VisibleHashesQuery, () => [slides, notes, labs, exam]],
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
  const readable = {
    coursesIn: async () => ({
      courses: [
        {
          ...os,
          mode: 'main',
          tops: [{ itemId: 'os-root' }, { itemId: 'notes-root' }],
        },
      ],
    }),
  } as unknown as Readable;
  return {
    search: new CourseSearch(
      queries.queries,
      scopes,
      new VisibleHashes(queries.queries, new InMemoryCache()),
      readable,
    ),
  };
}

const request = (fields: object) => searchRequest.parse(fields);
describe('CourseSearch', () => {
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
});
