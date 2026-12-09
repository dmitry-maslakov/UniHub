import { createHash } from 'node:crypto';
import { ContentHash, type Json } from '@app/kernel';
import { chunksOf } from './chunks.js';
import { POST_TEXT_VERSION } from './post-text.js';
import { kept, type Made, type Unpacking } from './unpacking.js';

// What the search index keeps besides the processors' texts, each keyed by
// a sha256 (connectors-v3.md, §4): an item's text (a post, a page) by its
// own hash, the names links give bytes or a text (a file's name, a post's
// title) by that hash, and the paths of the members an archive's tree kept
// by its content's hash. A record's chunks go by a hash, as a text's do, so
// a search answers each hash once: a name or a path by the content it
// names, with that content's pages, and an item's text and title by its
// own. Who may find what is the search's filter, a
// set of hashes, not the index's.

// a text's hash, the hash of the bytes or text named, the archive's
// content hash
export type RecordRef = {
  kind: 'text' | 'title' | 'tree';
  id: ContentHash;
};
export type RecordKind = RecordRef['kind'];

// and what it was made from, so the reconcile tells one that's out of date
export type RecordKey = RecordRef & { fingerprint: string };

// a chunk of the text, a name, a member's path
export interface RecordChunk {
  hash: ContentHash;
  text: string;
  // a title's: the whole name; a tree's: the member's path
  member?: string;
}

export interface RecordEntry {
  key: RecordKey;
  chunks: RecordChunk[];
}

// What the index says of a record: its key, and a digest of its chunks, so
// one made again from something else but of the same chunks has only this
// written again, its chunks and their vectors kept
export type RecordManifest = RecordKey & { digest: string };

// the ref as one string, for ids
export const refId = ({ kind, id }: RecordRef) => `${kind}__${id}`;

const sha256 = (text: string) =>
  ContentHash.parse(createHash('sha256').update(text).digest('hex'));
const digest = (value: Json) => sha256(JSON.stringify(value));

export const manifestOf = ({ key, chunks }: RecordEntry): RecordManifest => ({
  ...key,
  digest: digest(
    chunks.map(({ hash, text, member }) => [hash, text, member ?? null]),
  ),
});

// a text is the same for its hash; only the rule it is read by
// (POST_TEXT_VERSION) makes it again
export const textKey = (hash: ContentHash): RecordKey => ({
  kind: 'text',
  id: hash,
  fingerprint: `${POST_TEXT_VERSION}`,
});

// its text as read (post-text.ts) in chunks, by its hash
export const textEntry = (hash: ContentHash, text: string): RecordEntry => ({
  key: textKey(hash),
  chunks: chunksOf([text]).map(({ text }) => ({ hash, text })),
});

// the names a title record holds, at most: what many links name under as
// many names is found by the first of them, in their order
export const MAX_NAMES = 20;

// the names links give the bytes or text, each once, in order, up to
// MAX_NAMES
export const titleNames = (names: readonly string[]) =>
  [...new Set(names.map((name) => name.trim()).filter(Boolean))]
    .sort()
    .slice(0, MAX_NAMES);

// bytes or a text are titled anew when their links' names change
export const titleKey = (
  hash: ContentHash,
  names: readonly string[],
): RecordKey => ({
  kind: 'title',
  id: hash,
  fingerprint: digest(titleNames(names)),
});

// each name in chunks, by the hash named, the chunk saying which name it is
// of: a reader is shown a name only if a link of theirs gives it
export const titleEntry = (
  hash: ContentHash,
  names: readonly string[],
): RecordEntry => ({
  key: titleKey(hash, names),
  chunks: titleNames(names).flatMap((name) =>
    chunksOf([name]).map(({ text }) => ({ hash, text, member: name })),
  ),
});

// a tree is made again only for another unpacker version or policy
export const treeKey = ({
  hash,
  unpacker,
  version,
  policy,
}: Made): RecordKey => ({
  kind: 'tree',
  id: hash,
  fingerprint: `${unpacker}__${version}__${policy}`,
});

// the members kept, by their paths: one listed but not kept can't be read
export const treeEntry = (tree: Unpacking): RecordEntry => ({
  key: treeKey(tree),
  chunks: kept(tree.members).flatMap(({ path, hash }) =>
    chunksOf([path]).map(({ text }) => ({ hash, text, member: path })),
  ),
});
