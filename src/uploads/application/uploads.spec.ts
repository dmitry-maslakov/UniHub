import { Readable } from 'node:stream';
import {
  MoveIntoItselfError,
  NoSuchUploadError,
  NotATopFolderError,
  OverQuotaError,
  TooManyUnfinishedError,
} from '../domain/errors.js';
import { DEFAULT_FOLDER, FILE, FOLDER, SUBFOLDER } from '../domain/tree.js';
import {
  FakeCourses,
  FakeRuns,
  FakeSpaces,
  FakeTree,
} from './uploads.fakes.js';
import { Uploads } from './uploads.js';

const SHA = 'ab'.repeat(32);
const bytes = () => Readable.from([Buffer.from('abc')]);
const limits = { maxFileBytes: 100, unfinished: 0, maxUnfinished: 5 };

function setup() {
  const spaces = new FakeSpaces();
  const tree = new FakeTree();
  const runs = new FakeRuns(tree);
  const courses = new FakeCourses();
  const uploads = new Uploads(spaces, tree, runs, courses);
  return { spaces, tree, runs, courses, uploads };
}

describe('Uploads', () => {
  it("makes a folder as a run of the user's connection, made on first use", async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', ' OS ');
    const labs = await t.uploads.createFolder('ana', 'Labs', os);

    expect(t.runs.runs.map((r) => r.connectionId)).toEqual([
      'ana-up',
      'ana-up',
    ]);
    expect(await t.tree.item('ana-up', { itemId: os })).toMatchObject({
      type: FOLDER,
      title: 'OS',
      parentId: null,
    });
    expect(await t.tree.item('ana-up', { itemId: labs })).toMatchObject({
      type: SUBFOLDER,
      parentId: os,
      rootId: os,
    });
  });

  it("puts a file's item first, then its bytes, by its sha256", async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', 'OS');
    const file = await t.uploads.begin(
      'ana',
      {
        name: 'lab.pdf',
        type: 'application/pdf',
        parent: os,
        sha256: SHA,
        size: 3,
      },
      limits,
    );
    const id = await t.uploads.finish('ana', file, bytes);

    const [upsert, put] = t.runs.runs[1].writes;
    expect(upsert).toEqual([
      'upsert',
      [
        expect.objectContaining({
          parent: (await t.tree.item('ana-up', { itemId: os }))!.key,
          type: FILE,
          title: 'lab.pdf',
          mime: 'application/pdf',
          size: 3,
          contentId: SHA,
        }),
      ],
    ]);
    expect(put).toEqual(['putBlob', SHA, SHA]);
    expect(await t.tree.item('ana-up', { itemId: id })).toMatchObject({
      rootId: os,
      contentId: SHA,
    });
  });

  it('puts a file sent with no folder in the default one, made once', async () => {
    const t = setup();
    const file = await t.uploads.begin(
      'ana',
      { name: 'a', sha256: SHA, size: 3 },
      limits,
    );
    await t.uploads.finish('ana', file, bytes);
    await t.uploads.finish('ana', file, bytes);

    expect(t.runs.runs[0].writes[0][1]).toEqual([
      { key: DEFAULT_FOLDER.key, type: FOLDER, title: DEFAULT_FOLDER.title },
      expect.objectContaining({ parent: DEFAULT_FOLDER.key }),
    ]);
    expect(t.runs.runs[1].writes[0][1]).toEqual([
      expect.objectContaining({ parent: DEFAULT_FOLDER.key }),
    ]);
  });

  it('takes the item away again when its bytes are refused', async () => {
    const t = setup();
    const file = await t.uploads.begin(
      'ana',
      { name: 'a', sha256: SHA, size: 3 },
      limits,
    );
    const refused = new Error('the bytes do not hash to it');
    t.runs.refuseBlob = refused;
    await expect(t.uploads.finish('ana', file, bytes)).rejects.toBe(refused);

    const writes = t.runs.runs[0].writes;
    const [, fileItem] = writes[0][1] as { key: string }[];
    expect(writes.at(-1)).toEqual(['remove', [fileItem.key]]);
    // the default folder stays
    expect(t.tree.of('ana-up').size).toBe(1);
  });

  it('refuses before the bytes come a file past the quota left, or too many unfinished', async () => {
    const t = setup();
    t.tree.usageOf = { bytes: 990, items: 3, maxBytes: 1000, maxItems: 100 };
    await expect(
      t.uploads.begin('ana', { name: 'a', sha256: SHA, size: 11 }, limits),
    ).rejects.toThrow(new OverQuotaError(10));
    await expect(
      t.uploads.begin(
        'ana',
        { name: 'a', sha256: SHA, size: 1 },
        { ...limits, unfinished: 5 },
      ),
    ).rejects.toThrow(TooManyUnfinishedError);
  });

  it("knows no item but the user's own", async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', 'OS');
    await t.uploads.createFolder('bo', 'Mine');
    for (const write of [
      () => t.uploads.update('bo', os, { title: 'x' }),
      () => t.uploads.remove('bo', os),
      () => t.uploads.show('bo', os, 'os', null),
      () => t.uploads.createFolder('bo', 'x', os),
      () =>
        t.uploads.begin(
          'bo',
          { name: 'a', sha256: SHA, size: 1, parent: os },
          limits,
        ),
    ])
      await expect(write()).rejects.toThrow(NoSuchUploadError);
    await expect(t.uploads.remove('cy', os)).rejects.toThrow(NoSuchUploadError);
  });

  it('renames an item in place, and moves a folder with all in it', async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', 'OS');
    const net = await t.uploads.createFolder('ana', 'Net');
    const labs = await t.uploads.createFolder('ana', 'Labs', os);
    const file = await t.uploads.begin(
      'ana',
      { name: 'a', sha256: SHA, size: 3, parent: labs },
      limits,
    );
    const lab = await t.uploads.finish('ana', file, bytes);

    await t.uploads.update('ana', lab, { title: 'Lab 1' });
    expect(t.runs.runs.at(-1)!.writes).toEqual([
      ['upsert', [expect.objectContaining({ title: 'Lab 1' })]],
    ]);

    await t.uploads.update('ana', labs, { parent: net });
    expect(t.runs.runs.at(-1)!.writes[0][1]).toHaveLength(2);
    expect(await t.tree.item('ana-up', { itemId: lab })).toMatchObject({
      title: 'Lab 1',
      rootId: net,
    });

    await t.uploads.update('ana', labs, { parent: null });
    expect(await t.tree.item('ana-up', { itemId: labs })).toMatchObject({
      type: FOLDER,
      parentId: null,
    });
  });

  it('moves two folders into each other at once no further than one into the other', async () => {
    const t = setup();
    const a = await t.uploads.createFolder('ana', 'A');
    const b = await t.uploads.createFolder('ana', 'B');
    const moves = await Promise.allSettled([
      t.uploads.update('ana', a, { parent: b }),
      t.uploads.update('ana', b, { parent: a }),
    ]);

    expect(moves.map((m) => m.status)).toEqual(['fulfilled', 'rejected']);
    expect((moves[1] as PromiseRejectedResult).reason).toBeInstanceOf(
      MoveIntoItselfError,
    );
    expect(await t.tree.item('ana-up', { itemId: a })).toMatchObject({
      parentId: b,
    });
    expect(await t.tree.item('ana-up', { itemId: b })).toMatchObject({
      parentId: null,
    });
  });

  it('removes a folder with all in it', async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', 'OS');
    await t.uploads.createFolder('ana', 'Labs', os);
    const { key } = (await t.tree.item('ana-up', { itemId: os }))!;
    await t.uploads.remove('ana', os);
    expect(t.runs.runs.at(-1)!.writes).toEqual([['remove', [key]]]);
    expect(t.tree.of('ana-up').size).toBe(0);
  });

  it('shows a top folder alone in a course, and takes it out', async () => {
    const t = setup();
    const os = await t.uploads.createFolder('ana', 'OS');
    const labs = await t.uploads.createFolder('ana', 'Labs', os);
    await t.uploads.show('ana', os, 'os', 2026);
    expect(t.courses.shown.get(os)).toEqual({ course: 'os', year: 2026 });
    await expect(t.uploads.show('ana', labs, 'os', null)).rejects.toThrow(
      NotATopFolderError,
    );
    expect(await t.uploads.stop('ana', os)).toBe(true);
    expect(await t.uploads.stop('ana', os)).toBe(false);
  });

  it("tells a user's usage, none before their first upload", async () => {
    const t = setup();
    expect(await t.uploads.usage('ana')).toEqual(t.tree.usageOf);
  });
});
