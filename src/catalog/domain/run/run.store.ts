import type { Json } from '@app/kernel';
import type { Deferred } from './finish.js';
import type { Place } from './item.js';
import type { Lease } from './lease.js';

// A link's columns as a run writes them (connectors-v3.md, §2: what may
// depend on who looks)
export interface LinkRow {
  itemId: string;
  parentId: string | null;
  rootId: string | null;
  type: string;
  title: string;
  url: string | null;
  mime: string | null;
  size: number | null;
  publishedAt: Date | null;
  sourceUpdatedAt: Date | null;
  meta: Json | null;
  attrs: Json | null;
  textHash: string | null;
  contentRefId: string | null;
}

export interface ContentRefRow extends Lease {
  id: string;
  hash: string | null;
}

// Where a run's writes go: items, links, texts, content refs and sets, by
// the hub's ids. "Under" an item is every link of the connection below it
// by parents, at any depth; under no item (null), the whole connection.
// Writes go through the transaction of the unit of work they're in.
export abstract class RunStore {
  // the ids of these keys' items in the space, made for those not there
  abstract items(space: string, keys: string[]): Promise<Map<string, string>>;
  // the same, only of the items there are
  abstract findItems(
    space: string,
    keys: string[],
  ): Promise<Map<string, string>>;
  // where the connection's links of these items are, by item id
  abstract places(
    connectionId: string,
    itemIds: string[],
  ): Promise<Map<string, Place>>;
  abstract countLinks(connectionId: string): Promise<number>;
  // links written as the run confirmed them: a new one is confirmed `at`,
  // one there was keeps its confirmedAt (only a complete listing confirms)
  abstract saveLinks(
    connectionId: string,
    runId: string,
    rows: LinkRow[],
    at: Date,
  ): Promise<void>;
  // texts by their sha256, each kept once
  abstract saveTexts(texts: { hash: string; body: string }[]): Promise<void>;
  // the refs of these content ids in the space, made for those not there
  abstract contentRefs(
    space: string,
    contentIds: string[],
  ): Promise<Map<string, ContentRefRow>>;

  // the connection's links of these items, and all under them
  abstract removeLinks(
    connectionId: string,
    itemIds: string[],
  ): Promise<number>;
  // the connection's links right under the scope (its children; with no
  // scope, those with no parent) that the run didn't confirm go, and all
  // under them; the ones it did are confirmed `at`
  abstract completeScope(
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
    at: Date,
  ): Promise<number>;
  // all under the scope goes, and with a scope its own link
  abstract closeScope(
    connectionId: string,
    scopeItemId: string | null,
  ): Promise<number>;
  // all under the scope goes (its own link stays)
  abstract removeUnder(
    connectionId: string,
    scopeItemId: string | null,
  ): Promise<number>;
  // every link and set in use of the connection is confirmed `at`
  abstract confirmAll(connectionId: string, at: Date): Promise<void>;

  // the lease taken, if it's free for the run (leaseFree), atomically
  abstract takeLease(
    refId: string,
    runId: string,
    until: Date,
    now: Date,
  ): Promise<boolean>;
  // the run's lease, if it still holds it, renewed
  abstract renewLease(refId: string, runId: string, until: Date): Promise<void>;
  // the leases the run holds on bytes it never sent
  abstract releaseLeases(runId: string): Promise<void>;
  // the bytes of a ref, its lease gone; false if it had them already. A
  // ref that gets its bytes tells the outbox (CONTENT_REFERENCED)
  abstract storeContent(
    refId: string,
    hash: string,
    size: number,
    at: Date,
  ): Promise<boolean>;
  // the refs were asked about `at`, for the grace of the GC
  abstract seen(refIds: string[], at: Date): Promise<void>;
  // the bytes of a space's refs some link names, for a personal
  // connection's quota: a file taken away frees its share at once, whether
  // or not the GC has let go of its bytes yet
  abstract bytesOf(space: string): Promise<number>;
  // whether some link names the ref
  abstract named(refId: string): Promise<boolean>;

  // the id of a set, if the space has it
  abstract findSet(space: string, key: string): Promise<string | null>;
  // A set made of the connection's links under the scope that the run
  // confirmed, copied (a link an earlier run left isn't the run's list),
  // unless the space had it already (another run registered it): its id
  // either way
  abstract registerSet(
    space: string,
    key: string,
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
  ): Promise<string>;
  // the set the connection uses for the scope from now on, the last one
  // replaced, confirmed `at`
  abstract useSet(
    connectionId: string,
    scope: string,
    setId: string,
    at: Date,
  ): Promise<void>;
  // the sets the connection uses for the scope ('' for all of them)
  abstract dropSets(connectionId: string, scope: string): Promise<void>;

  // what a run leaves for its Finish: one of each kind per scope, the
  // last kept
  abstract defer(runId: string, step: Deferred): Promise<void>;
  abstract deferred(runId: string): Promise<Deferred[]>;
  abstract forget(runId: string): Promise<void>;
}
