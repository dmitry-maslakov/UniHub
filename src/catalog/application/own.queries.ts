import { Query } from '@nestjs/cqrs';

// What a part of the hub that writes to a user's own connection for them
// (uploads) reads of it: its links as the connection's own tree, by their
// Items' ids and the connector's keys, and how much of its quota it uses.
// What anyone reads through it goes through the reader's queries
// (queries.ts); these say nothing of who may read.

// A link of the connection, as the connector wrote it: the key it gave the
// item, its parent's (null at the top), what it named
export interface OwnItemDto {
  itemId: string;
  key: string;
  parentId: string | null;
  parentKey: string | null;
  // the top item it is, or is under; null for none
  rootId: string | null;
  type: string;
  title: string;
  mime: string | null;
  size: number | null;
  sourceUpdatedAt: Date | null;
  contentId: string | null;
  // its ancestors' Item ids, the nearest first
  ancestorIds: string[];
}

// the connection's link of the item, by its Item id or the connector's
// key; null for none
export class OwnItemQuery extends Query<OwnItemDto | null> {
  constructor(
    public readonly connectionId: string,
    public readonly by: { itemId: string } | { key: string },
  ) {
    super();
  }
}

// The item and all under it, a parent before its children (ancestorIds
// left empty); none for an item the connection has no link of
export class OwnSubtreeQuery extends Query<OwnItemDto[]> {
  constructor(
    public readonly connectionId: string,
    public readonly itemId: string,
  ) {
    super();
  }
}

// a personal connection's quota (PERSONAL_MAX_ITEMS, PERSONAL_MAX_BYTES)
// and what of it its links use, as the run writer counts them: the bytes
// some link of its space names, its links
export interface OwnUsageDto {
  bytes: number;
  items: number;
  maxBytes: number;
  maxItems: number;
}

export class OwnUsageQuery extends Query<OwnUsageDto> {
  constructor(
    public readonly connectionId: string,
    public readonly space: string,
  ) {
    super();
  }
}
