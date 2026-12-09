import { Query } from '@nestjs/cqrs';

// Which links a reader reads (connectors-v3.md, §3), as access works it out
// (its AccessScope): every one, an admin's; or the links of their
// connections (their own and their groups', active and not expired), of the
// sets those use, and, under the top items of the courses granted them by
// hand (grantRoots, Item ids), the links of groups' connections and of the
// sets those use, never another user's own. `at` is when it holds: a group's
// connection that has expired by then grants nothing. Catalog reads every
// list, count and search through it (read/access.ts), before anything is
// ranked.
export type LinkScope =
  | { readonly all: true }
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

// the sha256 of the bytes the links a scope reads name, each once: what a
// search may look through
export class VisibleHashesQuery extends Query<string[]> {
  constructor(public readonly scope: LinkScope) {
    super();
  }
}
