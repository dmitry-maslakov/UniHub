import { Query } from '@nestjs/cqrs';
import type { ContentHash, Json, MediaType, PortalId } from '@app/kernel';

// What processing and plugins read of items, whoever reads them: shapes
// from before links (a record's portal and id), filled from an item's links
// until those modules read contents by sha256. `portal` is the item's space,
// `externalId` its key; an item no link reaches any longer is `removed`.
// Ids are Items'.

export interface PortalCourseDto {
  id: string;
  portal: PortalId;
  externalId: string;
  name: string;
  url: string | null;
  meta: Json | null;
}

export interface ItemDto {
  id: string;
  portal: PortalId;
  externalId: string;
  portalCourseId: string | null;
  kind: string;
  title: string | null;
  url: string | null;
  publishedAt: Date | null;
  // its meta, and its text under `text` when it has one
  raw: Json;
  removed: boolean;
  // when the hub last changed a link of it
  updatedAt: Date;
}

export interface ItemStampDto {
  id: string;
  updatedAt: Date;
}

export interface FileDto {
  id: string;
  portal: PortalId;
  externalId: string;
  portalCourseId: string | null;
  itemId: string | null;
  name: string;
  path: string;
  url: string | null;
  size: number | null;
  mime: MediaType | null;
  sourceUpdatedAt: Date | null;
  contentHash: ContentHash | null;
  removed: boolean;
}

// a top item by its id
export class GetPortalCourseQuery extends Query<PortalCourseDto | null> {
  constructor(public readonly id: string) {
    super();
  }
}

// an item by its id, by the first of its links that names no content
export class GetItemQuery extends Query<ItemDto | null> {
  constructor(public readonly id: string) {
    super();
  }
}

// an item by its id, by the first of its links that names content
export class GetFileQuery extends Query<FileDto | null> {
  constructor(public readonly id: string) {
    super();
  }
}

// the items a link of which names these bytes
export class ListFilesOfContentQuery extends Query<FileDto[]> {
  constructor(public readonly hash: ContentHash) {
    super();
  }
}

// a page of items with a link that names no content, under a top item, by
// id, after the given one
export class ListItemsQuery extends Query<ItemStampDto[]> {
  constructor(
    public readonly after: string | null,
    public readonly limit: number,
  ) {
    super();
  }
}

// a page of items with a link that names bytes the hub has, by id, after
// the given one
export class ListFilesWithContentQuery extends Query<FileDto[]> {
  constructor(
    public readonly after: string | null,
    public readonly limit: number,
  ) {
    super();
  }
}
