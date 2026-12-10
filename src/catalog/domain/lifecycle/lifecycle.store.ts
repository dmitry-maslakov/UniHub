// What the lifecycle reads and removes (application/lifecycle.ts). Hashes
// are sha256 in hex; a call counts what it removed.
export abstract class LifecycleStore {
  // links of connections, and their sets, confirmed before `before`; of
  // connectors that confirm (Connector.confirms) only
  abstract closeUnconfirmed(
    before: Date,
  ): Promise<{ links: number; sets: number }>;
  // sets no connection has, made before `before`
  abstract removeUnusedSets(before: Date): Promise<number>;
  abstract removeUnlinkedItems(): Promise<number>;
  // refs no link names, not seen since `before` and not leased at `now`;
  // the hashes of the ones that held bytes
  abstract removeUnlinkedRefs(before: Date, now: Date): Promise<string[]>;
  // texts no link names, made before `before`
  abstract removeUnnamedTexts(before: Date): Promise<number>;
  // those of `hashes` that a ContentRef holds
  abstract held(hashes: readonly string[]): Promise<Set<string>>;
  // tells the outbox that no link names these bytes any more
  abstract announce(hashes: readonly string[]): Promise<void>;
}
