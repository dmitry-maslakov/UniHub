import type { TopItemKey } from '../values.js';

// who owns a connection, as connections keep it (identity's ids)
export interface SpaceOwner {
  type: 'user' | 'group';
  id: string;
}

// A top item, by its space and key, with the owner of its space: the one
// connection whose own space it is (a personal connector's, `p:` and its
// id), null for a space a connector's connections share
export interface OwnedTopItem {
  top: TopItemKey;
  owner: SpaceOwner | null;
}

export abstract class OwnTopItems {
  // the item by its id, if it is a top item (a link of it is its own root)
  abstract find(itemId: string): Promise<OwnedTopItem | null>;
}

// A user links their own top items to a course, as an admin links anyone's:
// those of a space of theirs alone, a connection they own themselves. A
// CourseLink is keyed by space and key, so theirs changes no one else's
// course: its links are their connection's, which nobody else reads (an
// admin neither, catalog's read/access.ts)
export const ownedBy = (item: OwnedTopItem, userId: string) =>
  item.owner?.type === 'user' && item.owner.id === userId;
