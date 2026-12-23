import {
  InvalidUploadError,
  MoveIntoItselfError,
  NotAFolderError,
  OverQuotaError,
  TooDeepError,
  TooManyUnfinishedError,
} from './errors.js';
import {
  checkFile,
  checkParent,
  checkUnfinished,
  FILE,
  FOLDER,
  MAX_DEPTH,
  placed,
  SUBFOLDER,
  titleOf,
  type Node,
} from './tree.js';

const node = (
  key: string,
  type: string,
  parent: Node | null,
  more: Partial<Node> = {},
): Node => ({
  itemId: `i:${key}`,
  key,
  parentId: parent?.itemId ?? null,
  parentKey: parent?.key ?? null,
  rootId:
    type === FOLDER
      ? `i:${key}`
      : parent && (parent.type === FOLDER ? parent.itemId : parent.rootId),
  type,
  title: key,
  mime: null,
  size: null,
  sourceUpdatedAt: null,
  contentId: null,
  ancestorIds: parent ? [parent.itemId, ...parent.ancestorIds] : [],
  ...more,
});

// os/ (top) with labs/ in it, and lab1.pdf in labs; notes/ another top
const os = node('os', FOLDER, null);
const labs = node('labs', SUBFOLDER, os);
const lab1 = node('lab1', FILE, labs, { contentId: 'ab', size: 3 });
const notes = node('notes', FOLDER, null);

describe('a name', () => {
  it('is text of 1 to 255 characters, with no path in it', () => {
    expect(titleOf('  Lab 1.pdf ')).toBe('Lab 1.pdf');
    for (const bad of ['', '   ', 'a/b', 'a\\b', '..', 'a\nb', 'x'.repeat(256)])
      expect(() => titleOf(bad), bad).toThrow(InvalidUploadError);
  });
});

describe('a file to come', () => {
  const sha = 'AB'.repeat(32);

  it('names its bytes by their sha256, and fits what is left and one file', () => {
    expect(
      checkFile({ name: 'a.pdf', sha256: sha, size: 10 }, 10, 100),
    ).toEqual({
      name: 'a.pdf',
      sha256: 'ab'.repeat(32),
      size: 10,
    });
    expect(() =>
      checkFile({ name: 'a', sha256: sha, size: 11 }, 10, 100),
    ).toThrow(new OverQuotaError(10));
    expect(() =>
      checkFile({ name: 'a', sha256: sha, size: 11 }, 100, 10),
    ).toThrow(new OverQuotaError(10));
  });

  it('keeps a media type by its essence, and drops anything else', () => {
    const typed = (type: string) =>
      checkFile({ name: 'a', type, sha256: sha, size: 1 }, 10, 10).type;
    expect(typed('Text/Plain; charset=utf-8')).toBe('text/plain');
    expect(typed('text/html\r\nSet-Cookie: x=1')).toBeUndefined();
    expect(typed('nonsense')).toBeUndefined();
  });

  it('says its sha256 and its length', () => {
    expect(() =>
      checkFile({ name: 'a', sha256: 'x', size: 1 }, 10, 10),
    ).toThrow(InvalidUploadError);
    expect(() => checkFile({ name: 'a', sha256: sha }, 10, 10)).toThrow(
      InvalidUploadError,
    );
  });

  it('waits for the unfinished ones past the most a user may have', () => {
    expect(() => checkUnfinished(4, 5)).not.toThrow();
    expect(() => checkUnfinished(5, 5)).toThrow(TooManyUnfinishedError);
  });
});

describe('a parent', () => {
  it('is a folder, or the top, no deeper than MAX_DEPTH', () => {
    expect(() => checkParent(null)).not.toThrow();
    expect(() => checkParent(labs)).not.toThrow();
    expect(() => checkParent(lab1)).toThrow(NotAFolderError);
    const deep = node('deep', SUBFOLDER, os, {
      ancestorIds: Array.from({ length: MAX_DEPTH - 2 }, (_, i) => `a${i}`),
    });
    expect(() => checkParent(deep)).not.toThrow();
    expect(() => checkParent(deep, 2)).toThrow(TooDeepError);
  });
});

describe('an item renamed or moved', () => {
  it('is sent alone when it stays under its top folder', () => {
    expect(placed([lab1], undefined, 'Lab 1.pdf')).toEqual([
      {
        key: 'lab1',
        parent: 'labs',
        type: FILE,
        title: 'Lab 1.pdf',
        size: 3,
        contentId: 'ab',
      },
    ]);
    expect(placed([lab1], os, undefined)).toEqual([
      expect.objectContaining({ key: 'lab1', parent: 'os', type: FILE }),
    ]);
  });

  it('is sent with all under it when it goes under another top folder', () => {
    expect(placed([labs, lab1], notes, undefined)).toEqual([
      expect.objectContaining({
        key: 'labs',
        parent: 'notes',
        type: SUBFOLDER,
      }),
      expect.objectContaining({ key: 'lab1', parent: 'labs', type: FILE }),
    ]);
  });

  it('is a top folder of its own once moved to the top, and a subfolder once in one', () => {
    const toTop = placed([labs, lab1], null, undefined);
    expect(toTop[0]).toEqual({ key: 'labs', type: FOLDER, title: 'labs' });
    expect(toTop).toHaveLength(2);
    expect(placed([notes], os, undefined)).toEqual([
      { key: 'notes', parent: 'os', type: SUBFOLDER, title: 'notes' },
    ]);
  });

  it('goes into no folder under it, a file not to the top', () => {
    expect(() => placed([os, labs, lab1], labs, undefined)).toThrow(
      MoveIntoItselfError,
    );
    expect(() => placed([os, labs, lab1], os, undefined)).toThrow(
      MoveIntoItselfError,
    );
    expect(() => placed([lab1], null, undefined)).toThrow(InvalidUploadError);
    expect(() => placed([notes], lab1, undefined)).toThrow(NotAFolderError);
  });
});
