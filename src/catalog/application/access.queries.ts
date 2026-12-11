import { Query } from '@nestjs/cqrs';

// Which links a reader reads (connectors-v3.md, §3), as access works it out
// (its AccessScope): an admin's, every one but those of another user's own
// connections (`viewer` the admin), whatever their status, and of the sets
// only such connections use; or the links of their connections (their own
// and their groups', active and not expired), of the sets those use, and,
// under the top items of the courses granted them by hand (grantRoots, Item
// ids), the links of groups' connections and of the sets those use, never
// another user's own. `at` is when it holds: a group's connection that has
// expired by then grants nothing. Catalog reads every list, count and
// search through it (read/access.ts), before anything is ranked.
export type LinkScope =
  | { readonly all: true; readonly viewer: string }
  | {
      readonly all: false;
      readonly connectionIds: readonly string[];
      readonly setIds: readonly string[];
      readonly grantRoots: readonly string[];
      readonly at: Date;
    };

export interface SetInUse {
  connectionId: string;
  setId: string;
}

// the sets these connections use (ConnectionSet), each with its connection
export class SetsInUseQuery extends Query<SetInUse[]> {
  constructor(public readonly connectionIds: readonly string[]) {
    super();
  }
}

// the top items these courses are made of (CourseLink by space and key), by
// their Item ids; a top item no connector has reported yet has none
export class CourseRootsQuery extends Query<string[]> {
  constructor(public readonly courseIds: readonly string[]) {
    super();
  }
}

// What a grant of these top items reads through: each group's connection
// with a link that is one of them or under one, and each group's connection
// using a set with such a link, with that set. Whatever its status: access
// tells which of them grant, and keys its caches by them, so a granting
// connection rejected, expired or changed changes the key at once
export interface GrantSource {
  connectionId: string;
  // the set it grants through, null for its own links
  setId: string | null;
}

export class GrantSourcesQuery extends Query<GrantSource[]> {
  constructor(public readonly rootIds: readonly string[]) {
    super();
  }
}

// the sha256 of the bytes the links a scope reads name, each once: what a
// search may look through. `texts` adds those of their items' texts;
// `rootIds` keeps the links under these top items (or the items themselves)
export class VisibleHashesQuery extends Query<string[]> {
  constructor(
    public readonly scope: LinkScope,
    public readonly options: {
      texts?: boolean;
      rootIds?: readonly string[];
    } = {},
  ) {
    super();
  }
}

// The top items each of these connections reads, by their space and key:
// those of its own links and of the sets it uses. Whatever its status: the
// caller names the connections it reads through
export interface ConnectionTopItem {
  connectionId: string;
  space: string;
  key: string;
}

export class ConnectionTopItemsQuery extends Query<ConnectionTopItem[]> {
  constructor(public readonly connectionIds: readonly string[]) {
    super();
  }
}
