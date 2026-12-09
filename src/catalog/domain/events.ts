import type { ContentHash } from '@app/kernel';

// What catalog tells the rest of the hub, through the outbox in the
// transaction that makes the change, by sha256: bytes and texts are
// processed and indexed once, whoever's links name them (connectors-v3.md,
// §4).

// bytes the hub now has under a content id (a run's PutBlob)
export const CONTENT_REFERENCED = 'catalog.content-referenced';
// bytes no link names any longer, their archives' members counted: the GC
// (step 11) says so, and what was made of them goes
export const CONTENT_UNREFERENCED = 'catalog.content-unreferenced';
// an item's text the hub keeps now, the first time a link names it
export const TEXT_REFERENCED = 'catalog.text-referenced';

export type RunEvent =
  | { topic: typeof CONTENT_REFERENCED; payload: { hash: ContentHash } }
  | { topic: typeof CONTENT_UNREFERENCED; payload: { hash: ContentHash } }
  | { topic: typeof TEXT_REFERENCED; payload: { hash: ContentHash } };

// every event catalog sends
export type CatalogEvent = RunEvent;
