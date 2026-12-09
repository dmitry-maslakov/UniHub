import { Query } from '@nestjs/cqrs';
import type { ContentHash, Json, MediaType, PluginName } from '@app/kernel';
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

// what the processors on made of some content: the newest version of each
// that has any parts, with its number of pages (slides, sections), without
// the text, the largest text first: the first is the content's main one
export class ListTextsQuery extends Query<TextInfo[]> {
  constructor(public readonly hash: ContentHash) {
    super();
  }
}

// one page (from 1) of the newest text made of some content, by the
// processor named or else the page's longest text. null if there's no such
// page, or its processor is off
export class GetTextPageQuery extends Query<TextPage | null> {
  constructor(
    public readonly hash: ContentHash,
    public readonly page: number,
    public readonly processor?: PluginName,
  ) {
    super();
  }
}

// one page (from 1) of every text made of some content, the newest of each
// processor on that has the page, the longest first
export class GetPageTextsQuery extends Query<TextPage[]> {
  constructor(
    public readonly hash: ContentHash,
    public readonly page: number,
  ) {
    super();
  }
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

// a page of the tree of some content, in the order its container lists
// them; none if it has no tree. A member's texts are those with parts
export class ListMembersQuery extends Query<MemberInfo[]> {
  constructor(
    public readonly hash: ContentHash,
    public readonly offset: number,
    public readonly limit: number,
  ) {
    super();
  }
}

export interface MemberContent {
  hash: ContentHash;
  mime: MediaType | null;
  // as stored
  size: number | null;
}

// the content of the member kept at `path` in the tree of some content,
// null if none is
export class FindMemberQuery extends Query<MemberContent | null> {
  constructor(
    public readonly hash: ContentHash,
    public readonly path: string,
  ) {
    super();
  }
}

// a member kept in the tree of a container content, that processors made
// a text of
export interface ContainedMember {
  container: ContentHash;
  path: string;
  hash: ContentHash;
}

// the members with a text in the trees of these contents, each tree in its
// order: what a search looks through besides the contents themselves
export class ListContainedQuery extends Query<ContainedMember[]> {
  constructor(public readonly hashes: readonly ContentHash[]) {
    super();
  }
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

// The hashes whose newest texts of the processors on match, or whose
// names, paths in archives or items' texts do, best first, at most `limit`
// hits. With an embedder, the texts nearest the query's meaning too: knn
// always has nearest ones, so then there are up to `limit` even when none
// has the words. Names are found by their words alone.
export class SearchTextsQuery extends Query<TextHit[]> {
  constructor(
    public readonly text: string,
    public readonly among: SearchScope,
    public readonly limit: number,
  ) {
    super();
  }
}

// where these contents are kept as members: each tree's container and the
// path there, in the trees' order; where a search finds a member
export class ListContainersQuery extends Query<ContainedMember[]> {
  constructor(public readonly hashes: readonly ContentHash[]) {
    super();
  }
}

// a post's text as the hub reads it, from what the portal sent of it: every
// string of `raw` but links and dates, HTML read as plain text
export class GetPostTextQuery extends Query<string> {
  constructor(public readonly raw: Json) {
    super();
  }
}

// some content a processor is yet to make a text of, and which kind: `text`
// for the light processors, `pictures` for the heavy ones (a model)
export interface WaitingContent {
  hash: ContentHash;
  text: boolean;
  pictures: boolean;
}

// The contents among these files that wait for a processor: it's on, it
// takes the file and has no representation of its current version yet.
// A content that nothing waits for is left out; one in several files waits
// if it does for any of them.
export class ListWaitingQuery extends Query<WaitingContent[]> {
  constructor(
    public readonly files: readonly {
      hash: ContentHash;
      name: string;
      mime: MediaType | null;
    }[],
  ) {
    super();
  }
}
