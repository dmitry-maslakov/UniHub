import { z } from 'zod';
import { MediaType, StoredText } from '@app/kernel';
import {
  InvalidUploadError,
  MoveIntoItselfError,
  NotAFolderError,
  OverQuotaError,
  TooDeepError,
  TooManyUnfinishedError,
} from './errors.js';

// A user's uploads as the items of their uploads connection (README,
// Uploads): folders and files, each by a key the hub gives it. A folder at
// the top is the connector's top type, so each is a top item of its own,
// which the user may show in a course; a folder in another is a subfolder,
// and a file is in a folder. The catalog roots a link at its nearest top
// item, so an item that moves to under another top folder is sent again
// with all under it.

export const UPLOADS = 'uploads';
export const FOLDER = 'folder';
export const SUBFOLDER = 'subfolder';
export const FILE = 'file';

// as many items as one of the catalog's upserts takes (its run writer's)
export const MAX_BATCH = 500;

// how deep folders go, the top one first; a path is at most 64 deep
export const MAX_DEPTH = 32;

// the folder a file sent with no folder goes in, made when there's none
export const DEFAULT_FOLDER = { key: 'default', title: 'My files' };

// a name as a folder or a file has it: no path in it, nothing that isn't
// text; a zip of the files takes it as it is (access's zip entry names)
export const Title = StoredText.trim()
  .min(1)
  .max(255)
  .refine((t) => !/[/\\\p{Cc}]/u.test(t), {
    message: 'no slashes or control characters',
  })
  .refine((t) => t !== '.' && t !== '..', { message: 'not . or ..' });

// the content id of a file: its sha256, as the client hashed it
export const Sha256 = z
  .string()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((s) => s.toLowerCase());

// An item of the user's uploads as the catalog has it: by its Item id and
// key, where it is and what it names
export interface Node {
  itemId: string;
  key: string;
  parentId: string | null;
  parentKey: string | null;
  rootId: string | null;
  type: string;
  title: string;
  mime: string | null;
  size: number | null;
  sourceUpdatedAt: Date | null;
  contentId: string | null;
  // the nearest first
  ancestorIds: string[];
}

// an item as the connection sends it (the catalog's ItemInput)
export interface Entry {
  key: string;
  parent?: string;
  type: string;
  title: string;
  mime?: string;
  size?: number;
  updatedAt?: Date;
  contentId?: string;
}

export const isFolder = (node: Pick<Node, 'type'>) =>
  node.type === FOLDER || node.type === SUBFOLDER;

// how deep an item right in this folder is: 1 at the top
const depthIn = (parent: Node | null) =>
  parent ? parent.ancestorIds.length + 2 : 1;

// A folder to put something in, `height` levels of folders tall (1 for a
// file or an empty folder): a folder, not too deep. None is the top
export function checkParent(parent: Node | null, height = 1) {
  if (parent && !isFolder(parent)) throw new NotAFolderError(parent.itemId);
  if (depthIn(parent) + height - 1 > MAX_DEPTH)
    throw new TooDeepError(MAX_DEPTH);
}

export const titleOf = (title: string) => {
  const parsed = Title.safeParse(title);
  if (!parsed.success)
    throw new InvalidUploadError(
      `a name of 1 to 255 characters, ${parsed.error.issues[0].message}`,
    );
  return parsed.data;
};

// a new folder in `parent`
export const folderEntry = (
  key: string,
  title: string,
  parent: Node | null,
): Entry => ({
  key,
  ...(parent && { parent: parent.key }),
  type: parent ? SUBFOLDER : FOLDER,
  title,
});

// what a file to come says of itself, as an upload's metadata has it
export interface FileMeta {
  name: string;
  type?: string;
  // the folder's Item id, none for the default folder
  parent?: string;
  sha256: string;
  size: number;
}

// The file's metadata, checked: a name, a sha256, its size within what
// the user has left (`left` bytes) and one file's largest (`maxBytes`)
export function checkFile(
  meta: {
    name?: string;
    type?: string;
    parent?: string;
    sha256?: string;
    size?: number;
  },
  left: number,
  maxBytes: number,
): FileMeta {
  const sha = Sha256.safeParse(meta.sha256);
  const type = MediaType.safeParse(meta.type);
  if (!sha.success) throw new InvalidUploadError('sha256 is 64 hex digits');
  if (meta.size === undefined || !Number.isSafeInteger(meta.size))
    throw new InvalidUploadError('its length, said when it begins');
  if (meta.size > Math.min(left, maxBytes))
    throw new OverQuotaError(meta.size > maxBytes ? maxBytes : left);
  return {
    name: titleOf(meta.name ?? ''),
    // a media type's essence, as a download's Content-Type takes it; none
    // for anything else, which is served as bytes
    ...(type.success && { type: type.data }),
    ...(meta.parent && { parent: meta.parent }),
    sha256: sha.data,
    size: meta.size,
  };
}

// at most `max` uploads begun and not finished at once
export function checkUnfinished(unfinished: number, max: number) {
  if (unfinished >= max) throw new TooManyUnfinishedError(max);
}

// a file uploaded into `parent`, named by its content id
export const fileEntry = (
  key: string,
  file: FileMeta,
  parent: Node | Entry,
  at: Date,
): Entry => ({
  key,
  parent: parent.key,
  type: FILE,
  title: file.name,
  ...(file.type && { mime: file.type }),
  size: file.size,
  updatedAt: at,
  contentId: file.sha256,
});

// an item as it is, sent again
const entryOf = (node: Node): Entry => ({
  key: node.key,
  ...(node.parentKey !== null && { parent: node.parentKey }),
  type: node.type,
  title: node.title,
  ...(node.mime !== null && { mime: node.mime }),
  ...(node.size !== null && { size: node.size }),
  ...(node.sourceUpdatedAt !== null && { updatedAt: node.sourceUpdatedAt }),
  ...(node.contentId !== null && { contentId: node.contentId }),
});

// The top item a folder or file has in `parent` (none: the top)
const rootIn = (node: Node, parent: Node | null) => {
  if (!parent) return isFolder(node) ? node.itemId : null;
  return parent.type === FOLDER ? parent.itemId : parent.rootId;
};

// How an item renamed or moved is sent: `subtree` is it and all under it,
// a parent before its children; `to` its new folder (null the top,
// undefined where it is), `title` its new name. Itself, when it stays
// under the same top item; with all under it, when it goes under another
// (the catalog roots each link at its nearest top item). A folder goes
// into no folder under it, and no deeper than MAX_DEPTH; a file goes into
// a folder, never to the top
export function placed(
  subtree: readonly Node[],
  to: Node | null | undefined,
  title: string | undefined,
): Entry[] {
  const [node] = subtree;
  const renamed = { ...entryOf(node), title: title ?? node.title };
  if (to === undefined) return [renamed];
  if (to && subtree.some((n) => n.itemId === to.itemId))
    throw new MoveIntoItselfError(node.itemId);
  if (!to && !isFolder(node))
    throw new InvalidUploadError('a file goes in a folder');
  checkParent(to, isFolder(node) ? heightOf(subtree) : 1);
  const { parent: _, ...rest } = renamed;
  const self: Entry = {
    ...rest,
    ...(to && { parent: to.key }),
    type: isFolder(node) ? (to ? SUBFOLDER : FOLDER) : FILE,
  };
  if (rootIn(node, to) === node.rootId && self.type === node.type)
    return [self];
  return [self, ...subtree.slice(1).map(entryOf)];
}

// how many levels of folders the subtree is, its top one counted
function heightOf(subtree: readonly Node[]) {
  const depth = new Map<string, number>([[subtree[0].itemId, 1]]);
  let height = 1;
  for (const n of subtree.slice(1)) {
    if (!isFolder(n) || n.parentId === null) continue;
    const d = (depth.get(n.parentId) ?? 1) + 1;
    depth.set(n.itemId, d);
    height = Math.max(height, d);
  }
  return height;
}
