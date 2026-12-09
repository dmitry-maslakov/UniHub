import { Query } from '@nestjs/cqrs';
import type { ContentHash, MediaType } from '@app/kernel';
import type { LinkScope } from './access.queries.js';

// What processing and search read of catalog, by sha256: bytes and texts
// are processed and indexed once, whoever's links name them
// (connectors-v3.md, §4).

// a name a link gives bytes it holds, and their type as it says
export interface ContentNameDto {
  name: string;
  mime: MediaType | null;
}

// the names and types the links holding these bytes give them, each pair
// once, in their order, at most `limit`; none once no link holds them
export class ContentNamesQuery extends Query<ContentNameDto[]> {
  constructor(
    public readonly hash: ContentHash,
    public readonly limit: number,
  ) {
    super();
  }
}

export interface LinkedContentDto {
  hash: ContentHash;
  // as ContentNamesQuery gives them
  names: ContentNameDto[];
}

// a page of the bytes links hold, by hash, after the given one: for
// walking all of them, each with up to `names` of its names
export class ListLinkedContentsQuery extends Query<LinkedContentDto[]> {
  constructor(
    public readonly after: ContentHash | null,
    public readonly limit: number,
    public readonly names: number,
  ) {
    super();
  }
}

// an item's text by its sha256, while a link names it; null otherwise
export class LinkedTextQuery extends Query<string | null> {
  constructor(public readonly hash: ContentHash) {
    super();
  }
}

// the titles the links naming this text give it (an announcement's, a
// page's), each once, in their order, at most `limit`; none once no link
// names it
export class TextNamesQuery extends Query<string[]> {
  constructor(
    public readonly hash: ContentHash,
    public readonly limit: number,
  ) {
    super();
  }
}

export interface LinkedTextDto {
  hash: ContentHash;
  // as TextNamesQuery gives them
  names: string[];
}

// a page of the texts links name, by hash, after the given one, each with
// up to `names` of its titles
export class ListLinkedTextsQuery extends Query<LinkedTextDto[]> {
  constructor(
    public readonly after: ContentHash | null,
    public readonly limit: number,
    public readonly names: number,
  ) {
    super();
  }
}

// What a search found, as a reader reads it: a link of theirs whose bytes
// or text are one of the hashes found, with the item it is of and the
// course it is under (an admin's, or its top item as a course of its own)
export interface FindingDto {
  linkId: string;
  itemId: string;
  type: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  contentHash: ContentHash | null;
  textHash: ContentHash | null;
  // null for a link under no top item
  course: { slug: string; name: string } | null;
}

// The links of `scope` holding these hashes (bytes or text), the reader's
// own connections' first, then groups', then sets', each order kept by
// link id. `rootIds` keeps those under these top items; `hiddenBy` leaves
// out those under a top item this user hides
export class ListFindingsQuery extends Query<FindingDto[]> {
  constructor(
    public readonly scope: LinkScope,
    public readonly hashes: readonly ContentHash[],
    public readonly options: {
      rootIds?: readonly string[];
      hiddenBy?: string;
    } = {},
  ) {
    super();
  }
}

// A course as a reader names it: an admin's course by its slug, or a top
// item of their scope by its own (topSlug); its name, and the top items it
// is made of (Item ids). Null if there's none, or the scope reads nothing
// of it
export interface NamedCourseDto {
  slug: string;
  name: string;
  rootIds: string[];
}

export class FindNamedCourseQuery extends Query<NamedCourseDto | null> {
  constructor(
    public readonly scope: LinkScope,
    public readonly slug: string,
  ) {
    super();
  }
}
