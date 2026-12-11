import { Readable } from 'node:stream';
import { MediaType, PluginName } from '@app/kernel';
import { FakeBus } from '../../../test/fake-bus.js';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import {
  CourseSlug,
  GetCourseFileQuery,
  GetCourseItemQuery,
  GetTextQuery,
  ListCourseFilesQuery,
  ListCourseItemsQuery,
  ListCoursesQuery,
  SharedContentQuery,
  type CourseFileDto,
  type CourseItemDto,
  type Reader,
} from '../../catalog/contracts.js';
import {
  AccessibleConnectionsQuery,
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
} from '../../connections/contracts.js';
import {
  FindMemberQuery,
  GetPageTextsQuery,
  GetTextPageQuery,
  ListMembersQuery,
  ListTextsQuery,
} from '../../processing/contracts.js';
import {
  connectionOf,
  courseOf,
  NOW,
  topItem,
  userOf,
} from './access.fakes.js';
import { CourseReader, MAX_WAITING, VIEW_SLOTS } from './course-reader.js';
import { NotReadableError, NotViewableError, ViewBusyError } from './errors.js';
import { Readable as ReadableItems } from './readable.js';
import { PageRenderer } from './renderer.js';
import { AccessScope, type AccessScopes } from './scope.js';

const content = '%PDF slides of f1';
const hash = sha256(content);

// ana reads the course os, of two top items; bo reads net
const os = courseOf(
  'os',
  [
    topItem('os-2026', { year: 2026, url: 'https://canvas.example/os' }),
    topItem('os-wiki', { tier: 1, connectorId: 'pmwiki', space: 'pmwiki' }),
  ],
  'os-id',
);
const net = courseOf('net', [topItem('net-top')]);
const readsOf: Record<string, string[]> = { ana: ['os'], bo: ['net'] };
const rootsOf = (user: string | null) =>
  [os, net]
    .filter(({ slug }) => readsOf[user ?? '']?.includes(slug))
    .flatMap(({ tops }) => tops.map(({ itemId }) => itemId));

const file = (id: string, rootId: string, content = true): CourseFileDto => ({
  id,
  rootId,
  parentId: null,
  type: 'file',
  name: `${id}.pdf`,
  path: '',
  url: null,
  size: 3,
  mime: MediaType.parse('application/pdf'),
  sourceUpdatedAt: new Date('2026-11-03T09:00:00Z'),
  contentHash: content ? hash : null,
});
const picture = 'png bytes';
const files = [
  file('f1', 'os-2026'),
  file('f2', 'net-top'),
  file('f3', 'os-2026', false),
  {
    ...file('f4', 'os-wiki'),
    name: 'plot.png',
    mime: MediaType.parse('image/png'),
    contentHash: sha256(picture),
  },
];

// three pages in any PDF; what it shows is the bytes it was given
class FakeRenderer extends PageRenderer {
  async image(data: Buffer) {
    return Buffer.from(`jpeg of ${data.toString()}`);
  }
  async pdf(data: Buffer, page: number) {
    if (page > 3) throw new NotReadableError('page');
    return {
      pages: 3,
      data: Buffer.from(`jpeg of ${data.toString()} p${page}`),
    };
  }
}
const item = (id: string, rootId: string): CourseItemDto => ({
  id,
  rootId,
  parentId: null,
  type: 'announcement',
  title: 'Exam',
  url: null,
  publishedAt: null,
  sourceUpdatedAt: null,
  meta: { message: 'on Monday' },
  attrs: null,
  textHash: 'text-of-exam',
});
// i3 has no text
const items = [
  item('i1', 'os-2026'),
  item('i2', 'net-top'),
  { ...item('i3', 'os-2026'), textHash: null },
];
const text = {
  processor: PluginName.parse('office-text'),
  version: 2,
  pages: 3,
};
// read off pictures, a page fewer
const scanned = {
  processor: PluginName.parse('ocr'),
  version: 1,
  pages: 2,
};
// f1 holds an archive too, with this member kept
const code = 'int main;';
const cMime = MediaType.parse('text/x-c');
const main = {
  path: 'lab/main.c',
  size: code.length,
  mime: cMime,
  leftOut: null,
  texts: [text],
};

// each user's scope their own connection: catalog's cut, as the fake makes
// it, is the top items of the courses they read
const visible =
  (reader: Reader) =>
  ({ rootId }: { rootId: string }) =>
    rootsOf(userOf(reader)).includes(rootId);

function reader(renderer: PageRenderer = new FakeRenderer()) {
  const scopes = {
    of: vi.fn(async (userId: string) =>
      AccessScope.of({
        userId,
        admin: false,
        connections: [
          {
            id: connectionOf(userId),
            ownerType: 'user',
            status: 'active',
            expiresAt: null,
            epoch: 0,
          },
        ],
        sets: [],
        grantRoots: [],
        at: NOW,
      }),
    ),
  };
  const queries = new FakeBus([
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        [os, net].filter(({ slug }) =>
          readsOf[userOf(reader) ?? '']?.includes(slug),
        ),
    ],
    [CoursePlacementsOfQuery, () => []],
    [
      CourseSettingsOfQuery,
      () => [{ space: 'pmwiki', key: 'nope', mode: 'background' }],
    ],
    [ListCourseItemsQuery, () => []],
    [ListCourseFilesQuery, () => [files[0]]],
    [
      AccessibleConnectionsQuery,
      ({ userId }: AccessibleConnectionsQuery) =>
        userId === 'ana' ? [{ readable: true }] : [],
    ],
    [
      GetCourseFileQuery,
      ({ reader, itemId }: GetCourseFileQuery) =>
        files.filter(visible(reader)).find((f) => f.id === itemId) ?? null,
    ],
    [
      GetCourseItemQuery,
      ({ reader, itemId }: GetCourseItemQuery) =>
        items.filter(visible(reader)).find((i) => i.id === itemId) ?? null,
    ],
    [GetTextQuery, ({ hash }: GetTextQuery) => `the text ${hash}`],
    [ListTextsQuery, () => [text]],
    [ListMembersQuery, () => [main]],
    [
      FindMemberQuery,
      ({ hash: container, path }: FindMemberQuery) =>
        container === hash && path === main.path
          ? { hash: sha256(code), mime: cMime, size: code.length }
          : null,
    ],
    [
      GetTextPageQuery,
      ({ page }: GetTextPageQuery) =>
        page <= text.pages ? { ...text, page, text: `page ${page}` } : null,
    ],
    // the pdf's text, and a longer one read off its pictures, on page 2 only
    [
      GetPageTextsQuery,
      ({ page }: GetPageTextsQuery) =>
        page <= text.pages
          ? [
              ...(page === 2
                ? [{ ...scanned, page, text: 'read off the picture of page 2' }]
                : []),
              { ...text, page, text: `page ${page}` },
            ]
          : [],
    ],
  ]);
  const blobs = new InMemoryBlobs({ holding: [content, code, picture] });
  const readable = new ReadableItems(
    queries.queries,
    scopes as unknown as AccessScopes,
  );
  return {
    queries,
    blobs,
    scopes,
    reader: new CourseReader(queries.queries, readable, blobs, renderer),
  };
}

const anaReads = async () => (await reader().scopes.of('ana')).reader();

describe('CourseReader', () => {
  it('lists the courses the user reads, by the links they read their top items through', async () => {
    const { reader: r, queries } = reader();
    expect(await r.courses('ana')).toEqual([
      {
        slug: 'os',
        name: 'OS',
        sources: ['canvas', 'pmwiki'],
        sourceCourses: [
          {
            id: 'os-2026',
            space: 'canvas',
            key: 'canvas.example/course:os-2026',
            title: 'os-2026',
            url: 'https://canvas.example/os',
            year: 2026,
            connector: 'canvas',
            via: 'own',
            placedBy: 'admin',
            overridden: false,
          },
          {
            id: 'os-wiki',
            space: 'pmwiki',
            key: 'canvas.example/course:os-wiki',
            title: 'os-wiki',
            url: null,
            year: null,
            connector: 'pmwiki',
            via: 'group',
            placedBy: 'admin',
            overridden: false,
          },
        ],
        mode: 'main',
        defaultMode: 'main',
        modeSet: false,
        hidden: false,
      },
    ]);
    expect(queries.sent).toContainEqual(new ListCoursesQuery(await anaReads()));
  });

  it('gives a course the mode the user set its top items to, and reads it as any other', async () => {
    const { reader: r, queries } = reader();
    queries.execute = async (q: object) =>
      q instanceof CourseSettingsOfQuery
        ? os.tops.map(({ space, key }) => ({ space, key, mode: 'background' }))
        : FakeBus.prototype.execute.call(queries, q);
    expect(await r.course('ana', CourseSlug.parse('os'))).toMatchObject({
      mode: 'background',
      defaultMode: 'main',
      modeSet: true,
      hidden: true,
    });
    await r.items('ana', CourseSlug.parse('os'), { offset: 0, limit: 5 });
    expect(queries.sent).toContainEqual(
      new ListCourseItemsQuery(await anaReads(), ['os-2026', 'os-wiki'], 0, 5),
    );
  });

  it('suggests the course on My courses a course of her own off it shares the most files with, as she reads both', async () => {
    const { reader: r, queries } = reader();
    queries.execute = async (q: object) => {
      queries.sent.push(q);
      if (q instanceof ListCoursesQuery) return [os, net];
      if (q instanceof CourseSettingsOfQuery)
        return [{ space: 'canvas', key: net.tops[0].key, mode: 'search' }];
      if (q instanceof CoursePlacementsOfQuery) return [];
      if (q instanceof SharedContentQuery)
        return [
          { candidateRootId: 'os-2026', hash: 'h1' },
          { candidateRootId: 'os-wiki', hash: 'h1' },
          { candidateRootId: 'os-wiki', hash: 'h2' },
        ];
      return null;
    };
    expect(await r.course('ana', CourseSlug.parse('net'))).toMatchObject({
      mode: 'search',
      suggestedInto: { slug: 'os', name: 'OS', shared: 2 },
    });
    expect(queries.sent).toContainEqual(
      new SharedContentQuery(
        await anaReads(),
        ['net-top'],
        ['os-2026', 'os-wiki'],
      ),
    );
    // an admin's course, or one on My courses, has none to suggest
    expect(await r.course('ana', CourseSlug.parse('os'))).toMatchObject({
      suggestedInto: null,
    });
    expect(
      queries.sent.filter((q) => q instanceof SharedContentQuery),
    ).toHaveLength(1);
  });

  it('tells why she reads no course: no connection she reads through', async () => {
    const { reader: r } = reader();
    expect(await r.noCourses('bo', 'https://hub.example.edu/sources')).toMatch(
      /^No courses: the user hasn't connected a source yet/,
    );
    expect(
      await r.noCourses('ana', 'https://hub.example.edu/sources'),
    ).toBeNull();
  });

  it('pages a course it may read, of all its top items, and finds none of the others', async () => {
    const { reader: r, queries } = reader();
    const page = { offset: 10, limit: 5 };

    expect(await r.files('ana', CourseSlug.parse('os'), page)).toEqual([
      expect.objectContaining({
        id: 'f1',
        hasContent: true,
        changedAt: new Date('2026-11-03T09:00:00Z'),
      }),
    ]);
    expect(queries.sent).toContainEqual(
      new ListCourseFilesQuery(await anaReads(), ['os-2026', 'os-wiki'], 10, 5),
    );
    for (const slug of ['net', 'nope'])
      await expect(
        r.items('ana', CourseSlug.parse(slug), page),
      ).rejects.toThrowError(new NotReadableError('course'));
  });

  it('finds a file as her scope reads it now', async () => {
    const { reader: r, queries } = reader();
    expect(await r.file('ana', 'f1')).toEqual(
      expect.objectContaining({ id: 'f1', texts: [text] }),
    );
    expect(queries.sent).toContainEqual(
      new GetCourseFileQuery(await anaReads(), 'f1'),
    );
  });

  it("answers the same for a file of someone else's course and none", async () => {
    const { reader: r } = reader();
    for (const id of ['f2', 'missing']) {
      await expect(r.file('ana', id)).rejects.toThrowError(
        new NotReadableError('file'),
      );
      await expect(r.content('ana', id)).rejects.toBeInstanceOf(
        NotReadableError,
      );
    }
  });

  // as search finds it
  it('opens an item of a course it may read, and none of the others', async () => {
    const { reader: r } = reader();

    expect(await r.item('ana', 'i1')).toEqual({
      id: 'i1',
      sourceCourseId: 'os-2026',
      parentId: null,
      type: 'announcement',
      title: 'Exam',
      url: null,
      publishedAt: null,
      changedAt: null,
      meta: { message: 'on Monday' },
      attrs: null,
      hasText: true,
    });
    for (const id of ['i2', 'nope'])
      await expect(r.item('ana', id)).rejects.toThrowError(
        new NotReadableError('item'),
      );
  });

  it("reads an item's text, and none of one without", async () => {
    const { reader: r, queries } = reader();

    expect(await r.itemText('ana', 'i1')).toEqual({
      text: 'the text text-of-exam',
    });
    // no text, someone else's, none: one answer, and nothing read
    for (const id of ['i3', 'i2', 'nope'])
      await expect(r.itemText('ana', id)).rejects.toThrowError(
        new NotReadableError('item'),
      );
    expect(queries.sent.filter((q) => q instanceof GetTextQuery)).toEqual([
      new GetTextQuery('text-of-exam'),
    ]);
  });

  it('lists the files right under one item', async () => {
    const { reader: r, queries } = reader();

    await r.files('ana', CourseSlug.parse('os'), {
      offset: 0,
      limit: 200,
      item: 'i1',
    });
    expect(queries.sent).toContainEqual(
      new ListCourseFilesQuery(
        await anaReads(),
        ['os-2026', 'os-wiki'],
        0,
        200,
        'i1',
      ),
    );
  });

  it('reads text and content only of a file that has some', async () => {
    const { reader: r } = reader();
    expect(await r.text('ana', 'f1', { page: 2 })).toEqual(
      expect.objectContaining({ page: 2, text: 'page 2' }),
    );
    await expect(r.text('ana', 'f1', { page: 4 })).rejects.toThrowError(
      new NotReadableError('page'),
    );
    await expect(r.text('ana', 'f3', { page: 1 })).rejects.toThrowError(
      new NotReadableError('file'),
    );

    const { stream, name } = await r.content('ana', 'f1');
    expect(name).toBe('f1.pdf');
    expect((await stream.toArray()).join('')).toBe(content);
  });

  it("reads every text of a page, with the largest of their page counts, as its member's too", async () => {
    const { reader: r, queries } = reader();

    expect(await r.texts('ana', 'f1', { page: 2 })).toEqual({
      page: 2,
      pages: 3,
      texts: [
        {
          processor: 'ocr',
          version: 1,
          text: 'read off the picture of page 2',
        },
        { processor: 'office-text', version: 2, text: 'page 2' },
      ],
    });
    expect((await r.texts('ana', 'f1', { page: 1 })).texts).toHaveLength(1);
    await r.texts('ana', 'f1', { page: 1, member: 'lab/main.c' });
    expect(queries.sent).toContainEqual(new GetPageTextsQuery(sha256(code), 1));
    await expect(r.texts('ana', 'f1', { page: 4 })).rejects.toThrowError(
      new NotReadableError('page'),
    );
    await expect(r.texts('ana', 'f3', { page: 1 })).rejects.toThrowError(
      new NotReadableError('file'),
    );
  });

  it('shows an image, or a page of a PDF, as a picture, by the access content has', async () => {
    const { reader: r } = reader();
    expect(await r.view('ana', 'f4', { page: 1 })).toEqual({
      name: 'plot.png',
      data: Buffer.from(`jpeg of ${picture}`),
      mime: 'image/jpeg',
      pages: null,
      page: null,
    });
    const shown = await r.view('ana', 'f1', { page: 2 });
    expect(shown).toEqual(
      expect.objectContaining({ pages: 3, page: 2, mime: 'image/jpeg' }),
    );
    expect(shown.data.toString()).toBe(`jpeg of ${content} p2`);
    await expect(r.view('ana', 'f1', { page: 4 })).rejects.toThrowError(
      new NotReadableError('page'),
    );
    // another course's, and a file without content: not found, as content()
    await expect(r.view('ana', 'f2', { page: 1 })).rejects.toThrowError(
      new NotReadableError('file'),
    );
    await expect(r.view('ana', 'f3', { page: 1 })).rejects.toThrowError(
      new NotReadableError('file'),
    );
    // a member that is code
    await expect(
      r.view('ana', 'f1', { page: 1, member: main.path }),
    ).rejects.toBeInstanceOf(NotViewableError);
  });

  it('refuses an image or a PDF past its limit, without reading on', async () => {
    const { reader: r, blobs } = reader();
    const chunk = Buffer.alloc(1024 * 1024);
    let read = 0;
    const endless = () =>
      Readable.from(
        (function* () {
          for (;;) {
            read += 1;
            yield chunk;
          }
        })(),
      );
    vi.spyOn(blobs, 'get').mockImplementation(async () => endless());
    await expect(r.view('ana', 'f4', { page: 1 })).rejects.toThrowError(
      new NotViewableError('too large'),
    );
    expect(read).toBeLessThanOrEqual(34);
    await expect(r.view('ana', 'f1', { page: 1 })).rejects.toThrowError(
      new NotViewableError('too large'),
    );
  });

  it('draws two pictures at once, the rest wait, and a long queue is refused', async () => {
    let drawing = 0;
    let most = 0;
    const gate = Promise.withResolvers<void>();
    class Slow extends FakeRenderer {
      override async image(data: Buffer) {
        drawing += 1;
        most = Math.max(most, drawing);
        await gate.promise;
        drawing -= 1;
        return super.image(data);
      }
    }
    const { reader: r } = reader(new Slow());
    const asked = Array.from({ length: VIEW_SLOTS + MAX_WAITING }, () =>
      r.view('ana', 'f4', { page: 1 }),
    );
    await vi.waitFor(() => expect(drawing).toBe(VIEW_SLOTS));
    await expect(r.view('ana', 'f4', { page: 1 })).rejects.toBeInstanceOf(
      ViewBusyError,
    );
    gate.resolve();
    await Promise.all(asked);
    expect(most).toBe(VIEW_SLOTS);
  });

  it('pages the members of a file it may read', async () => {
    const { reader: r, queries } = reader();

    expect(await r.members('ana', 'f1', { offset: 5, limit: 10 })).toEqual([
      main,
    ]);
    expect(queries.sent).toContainEqual(new ListMembersQuery(hash, 5, 10));
    await expect(
      r.members('ana', 'f2', { offset: 0, limit: 10 }),
    ).rejects.toThrowError(new NotReadableError('file'));
    // no content yet, so no members
    expect(await r.members('ana', 'f3', { offset: 0, limit: 10 })).toEqual([]);
  });

  it('reads a member kept in a file it may read, by its path', async () => {
    const { reader: r, queries } = reader();

    expect(
      await r.text('ana', 'f1', { page: 1, member: 'lab/main.c' }),
    ).toEqual(expect.objectContaining({ text: 'page 1' }));
    // looked up in the tree of the file's own content, and no other
    expect(queries.sent).toContainEqual(
      new FindMemberQuery(hash, 'lab/main.c'),
    );
    expect(queries.sent).toContainEqual(
      new GetTextPageQuery(sha256(code), 1, undefined),
    );
    const { stream, name, mime } = await r.content('ana', 'f1', 'lab/main.c');
    expect({ name, mime }).toEqual({ name: 'main.c', mime: cMime });
    expect((await stream.toArray()).join('')).toBe(code);
  });

  it("names what content opens without opening it: the file's folder, or its archive's for a member", async () => {
    const { reader: r } = reader();

    expect(await r.entry('ana', 'f1')).toEqual({
      name: 'f1.pdf',
      path: '',
      size: content.length,
      course: 'os-2026',
      archive: undefined,
    });
    expect(await r.entry('ana', 'f1', 'lab/main.c')).toEqual({
      name: 'main.c',
      path: '',
      size: code.length,
      course: 'os-2026',
      archive: 'f1.pdf',
    });
    // as content() refuses
    await expect(r.entry('ana', 'f3')).rejects.toThrowError(
      new NotReadableError('file'),
    );
    await expect(r.entry('ana', 'f2')).rejects.toThrowError(
      new NotReadableError('file'),
    );
    await expect(r.entry('ana', 'f1', 'lab/gone.c')).rejects.toThrowError(
      new NotReadableError('member'),
    );
  });

  it('asks for her scope once when it reads several files', async () => {
    const { reader: r, scopes } = reader();

    const reading = await r.readingFiles('ana');
    await reading.entry('f1');
    await reading.content('f1');
    await reading.entry('f1', 'lab/main.c');

    expect(scopes.of).toHaveBeenCalledTimes(1);
    await expect(reading.entry('f2')).rejects.toThrowError(
      new NotReadableError('file'),
    );
  });

  it('sizes a file by what is stored, whatever its source reported', async () => {
    const { reader: r } = reader();
    const blank = { ...files[0]!, size: null };
    files.splice(0, 1, blank);
    try {
      expect(await r.entry('ana', 'f1')).toMatchObject({
        size: content.length,
      });
    } finally {
      files.splice(0, 1, file('f1', 'os-2026'));
    }
  });

  it('names the courses she reads by the ids of their top items', async () => {
    const { reader: r } = reader();
    expect(await r.courseNames('ana')).toEqual(
      new Map([
        ['os-2026', { slug: 'os', name: 'OS' }],
        ['os-wiki', { slug: 'os', name: 'OS' }],
      ]),
    );
  });

  it('finds no member not kept, and looks up none in a file it may not read', async () => {
    const { reader: r, queries } = reader();

    await expect(
      r.text('ana', 'f1', { page: 1, member: 'lab/gone.c' }),
    ).rejects.toThrowError(new NotReadableError('member'));
    await expect(r.content('ana', 'f2', 'lab/main.c')).rejects.toThrowError(
      new NotReadableError('file'),
    );
    expect(
      queries.sent.filter((q) => q instanceof FindMemberQuery),
    ).toHaveLength(1);
  });
});
