import type { ContentHash, MediaType, PluginName } from '@app/kernel';
import type { RecordKind } from '../domain/records.js';
import type { LeftOut } from '../domain/unpacking.js';

// What other modules read of processing: the texts straight from the
// database (infrastructure/read), and a search over them in the index
// (SearchTexts).

export interface TextInfo {
  processor: PluginName;
  version: number;
  pages: number;
}

export interface TextPage extends TextInfo {
  page: number;
  text: string;
}

// A member of a container's tree, kept with what processors made of it, or
// listed with why it wasn't
export interface MemberInfo {
  // a nested container's members under its path
  path: string;
  size: number | null;
  mime: MediaType | null;
  leftOut: LeftOut | null;
  texts: TextInfo[];
}

export interface MemberContent {
  hash: ContentHash;
  mime: MediaType | null;
  // as stored
  size: number | null;
}

// a member kept in the tree of a container content, that processors made
// a text of
export interface ContainedMember {
  container: ContentHash;
  path: string;
  hash: ContentHash;
}

// A fragment of a chunk's text and where in it the query's words are:
// UTF-16 offsets into `text` (the chunk as indexed, NFC), each [start, end).
// Plain text: whatever HTML the source had comes as it was.
export interface Snippet {
  text: string;
  highlights: [start: number, end: number][];
}

// a record that matched, by its best chunk there: the bytes' names, an
// archive's tree, an item's text
export interface RecordMatch {
  kind: RecordKind;
  // the hash it is keyed by: the bytes', the archive's, the text's
  record: string;
  // a title's: the name that matched; a tree's: the path of the member that
  // holds the content
  member: string | null;
  snippet: Snippet;
}

export interface TextHit {
  // the bytes, or an item's text
  hash: ContentHash;
  // of its texts, best first, each page once, by its best chunk (at most 3)
  pages: {
    processor: PluginName;
    version: number;
    page: number;
    snippet: Snippet;
  }[];
  // what else matched, best first, each once: names of the bytes, paths of
  // members holding them, the text it is
  records: RecordMatch[];
}

// What a search may look through, as much as its caller may read: the
// index knows nothing of who reads what. Everything is keyed by sha256
export interface SearchScope {
  // the hashes it may find: bytes (and the members with a text of those
  // that are archives) and items' texts; null for every one (an admin's)
  hashes: readonly ContentHash[] | null;
  // the bytes' texts, their names and the paths in archives
  contents: boolean;
  // the items' texts
  texts: boolean;
}

// some content a processor is yet to make a text of, and which kind: `text`
// for the light processors, `pictures` for the heavy ones (a model)
export interface WaitingContent {
  hash: ContentHash;
  text: boolean;
  pictures: boolean;
}
