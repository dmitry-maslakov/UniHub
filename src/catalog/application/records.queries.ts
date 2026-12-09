import { Query } from '@nestjs/cqrs';
import type { ContentHash, Json, MediaType, PortalId } from '@app/kernel';

// What plugins read of items through the sdk's HubReader, whoever reads
// them: shapes from before links (a record's portal and id), filled from an
// item's links (processing reads contents by sha256, content.queries.ts). `portal` is the item's space,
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
