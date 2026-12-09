import { Query } from '@nestjs/cqrs';
import type { ContentHash, Json, MediaType } from '@app/kernel';
import type { LinkScope } from './access.queries.js';

// What other modules read from catalog: shapes of their own, so catalog's
// records can change without breaking them. Read straight from the database
// (infrastructure/read), past the aggregates.
//
// A reader reads items through links (connectors-v3.md, §2-§3): every query
// here finds only the links their LinkScope reads (read/access.ts), and an
// item once, however many of them reach it. Its metadata comes from one of
// those, picked the same way each time: the first of `prefer` that reaches
// it (their own connections', then those subscribed to, then their groups'),
// then any other (a grant's), then by the link's id. Ids are Items': the
// same whichever link a reader reads an item by, and across runs.

// links of these connections, or of the sets they use
export interface LinkTier {
  readonly connectionIds: readonly string[];
  readonly setIds: readonly string[];
}

export interface Reader {
  readonly scope: LinkScope;
  // the reader's own links first: an item's metadata is the first tier's
  // that has it
  readonly prefer: readonly LinkTier[];
}

export interface CourseRef {
  id: string;
  slug: string;
  name: string;
}

// A top item (a source's course) as a reader reads it, by the link they read
// it through: `tier` is that link's place in the reader's `prefer`, its
// length for a link of none of them (a grant's)
export interface TopItemDto {
  itemId: string;
  space: string;
  key: string;
  title: string;
  url: string | null;
  // the connector of the link's connection, or of a connection using its set
  connectorId: string | null;
  tier: number;
  // the academic year an admin linked it for, null when it spans years or
  // isn't linked
  year: number | null;
}

// The top items a reader reads, as courses: those an admin linked to a
// course together, under the course's slug and name (`id` the course's);
// any other a course of its own, by topSlug and its title (`id` null)
export interface CourseDto {
  id: string | null;
  slug: string;
  name: string;
  // by year, those that span years last, then by title
  tops: TopItemDto[];
}

// a reader's courses, by name
export class ListCoursesQuery extends Query<CourseDto[]> {
  constructor(public readonly reader: Reader) {
    super();
  }
}

// An item under a top item, with no content: a post, a page, a folder, an
// event, a file the source shows and doesn't give. `parentId` is the item
// it is under, null when it's right under its top item
export interface CourseItemDto {
  id: string;
  rootId: string;
  parentId: string | null;
  type: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  // when the source says it last changed
  sourceUpdatedAt: Date | null;
  meta: Json | null;
  attrs: Json | null;
  // its text (GetTextQuery), when the connector sent one
  textHash: string | null;
}

// The items of these top items the reader reads, newest first, without
// those that have content (files)
export class ListCourseItemsQuery extends Query<CourseItemDto[]> {
  constructor(
    public readonly reader: Reader,
    public readonly rootIds: readonly string[],
    public readonly offset: number,
    public readonly limit: number,
  ) {
    super();
  }
}

// one of them by its id, null when the reader reads it through no link under
// a top item, or it has content
export class GetCourseItemQuery extends Query<CourseItemDto | null> {
  constructor(
    public readonly reader: Reader,
    public readonly itemId: string,
  ) {
    super();
  }
}

// An item under a top item with content: a link of it the reader reads
// names its bytes (ContentRef). `contentHash` is null till the hub has them;
// it's the bytes of the reader's first link that has them. `path` is the
// titles of the items between its top item and it, by its metadata's link
export interface CourseFileDto {
  id: string;
  rootId: string;
  parentId: string | null;
  type: string;
  name: string;
  path: string;
  url: string | null;
  size: number | null;
  mime: MediaType | null;
  sourceUpdatedAt: Date | null;
  contentHash: ContentHash | null;
}

// their files by path and name; with `parentId`, those right under it
export class ListCourseFilesQuery extends Query<CourseFileDto[]> {
  constructor(
    public readonly reader: Reader,
    public readonly rootIds: readonly string[],
    public readonly offset: number,
    public readonly limit: number,
    public readonly parentId?: string,
  ) {
    super();
  }
}

// one file by its id, null when the reader reads it through no link under a
// top item, or it has no content
export class GetCourseFileQuery extends Query<CourseFileDto | null> {
  constructor(
    public readonly reader: Reader,
    public readonly itemId: string,
  ) {
    super();
  }
}

// A file's bytes as the counts of what processors have read need them
export interface CourseContentDto {
  rootId: string;
  hash: ContentHash;
  name: string;
  mime: MediaType | null;
}

// the files the reader reads whose bytes the hub has, of these top items or
// of all, in no order
export class ListCourseContentsQuery extends Query<CourseContentDto[]> {
  constructor(
    public readonly reader: Reader,
    public readonly rootIds: readonly string[] | null,
  ) {
    super();
  }
}

// a file the reader reads whose bytes the hub has, as search answers it
export interface VisibleContentDto {
  fileId: string;
  rootId: string;
  hash: ContentHash;
  name: string;
  path: string;
}

// those of these top items or of all, by path and name: what search may
// look through
export class ListVisibleContentQuery extends Query<VisibleContentDto[]> {
  constructor(
    public readonly reader: Reader,
    public readonly rootIds: readonly string[] | null,
  ) {
    super();
  }
}

// an item the reader reads with a text, as search answers it
export interface VisibleItemDto {
  itemId: string;
  rootId: string;
  type: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  textHash: string;
}

// those of these top items or of all, in no order
export class ListVisibleItemsQuery extends Query<VisibleItemDto[]> {
  constructor(
    public readonly reader: Reader,
    public readonly rootIds: readonly string[] | null,
  ) {
    super();
  }
}

// a text items name by its sha256, null for one the hub doesn't keep
export class GetTextQuery extends Query<string | null> {
  constructor(public readonly hash: string) {
    super();
  }
}

// What admins read: the courses they made and the top items they link.
// An admin learns nothing of what users' own connections hold: a top item
// is named by the links of groups' connections (or the sets they use) alone.

// a top item a course links, by its space and key, whether a connector
// reported it or not; `title` is a group's link's, null without one
export interface HubLinkDto {
  space: string;
  key: string;
  year: number | null;
  title: string | null;
  connectorId: string | null;
}

export interface HubCourseDto extends CourseRef {
  // by year, those that span years last
  links: HubLinkDto[];
}

// every course an admin made, by slug
export class ListHubCoursesQuery extends Query<HubCourseDto[]> {}

// a top item of a group's connection, and the course it's linked to
export interface LinkableTopItemDto {
  space: string;
  key: string;
  title: string;
  connectorId: string | null;
  course: CourseRef | null;
}

// every top item of groups' connections, in no order: those an admin links
export class ListLinkableTopItemsQuery extends Query<LinkableTopItemDto[]> {}

// an admin's course by the id catalog gave it
export class FindCourseQuery extends Query<CourseRef | null> {
  constructor(public readonly by: { id: string }) {
    super();
  }
}
