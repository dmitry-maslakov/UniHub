import { Query } from '@nestjs/cqrs';

// Which links a reader reads (connectors-v3.md, §3), as access works it out
// (its AccessScope): an admin's, every one but those of another user's own
// connections (`viewer` the admin), whatever their status, and of the sets
// only such connections use; or the links of their connections (their own
// and their groups', active and not expired) and of the sets those use.
// Catalog reads every list, count and search through it (read/access.ts),
// before anything is ranked.
export type LinkScope =
  | { readonly all: true; readonly viewer: string }
  | {
      readonly all: false;
      readonly connectionIds: readonly string[];
      readonly setIds: readonly string[];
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
