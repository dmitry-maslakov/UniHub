import type { Archived } from '../domain/lifecycle/lifecycle.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';
import { DerivedContent } from './lifecycle.ports.js';

// In-memory ports of Lifecycle for its unit tests: the ContentRefs and what
// was made of bytes as plain lists, the same rules of what's an orphan and
// what's held that PrismaLifecycleStore keeps.

export interface FakeRef {
  hash: string | null;
  linked: boolean;
  lastSeenAt: Date;
  leaseUntil?: Date;
}

export class InMemoryLifecycleStore extends LifecycleStore {
  readonly refs: FakeRef[] = [];
  // the hashes with a text or a tree made of them
  derived = new Set<string>();
  // members of trees, by the tree's hash
  members: Archived[] = [];
  closed = { links: 0, sets: 0 };
  readonly seenBy: { insurance?: Date; grace?: Date } = {};
  readonly announced: string[] = [];

  async closeUnconfirmed(before: Date) {
    this.seenBy.insurance = before;
    return this.closed;
  }

  async removeUnusedSets(before: Date) {
    this.seenBy.grace = before;
    return 0;
  }

  async removeUnlinkedItems() {
    return 0;
  }

  async removeUnlinkedRefs(before: Date, now: Date) {
    const gone = this.refs.filter(
      (ref) =>
        !ref.linked &&
        ref.lastSeenAt < before &&
        (!ref.leaseUntil || ref.leaseUntil < now),
    );
    for (const ref of gone) this.refs.splice(this.refs.indexOf(ref), 1);
    return gone.flatMap(({ hash }) => (hash ? [hash] : []));
  }

  async removeUnnamedTexts() {
    return 0;
  }

  async orphans(after: string | null, limit: number) {
    const held = await this.held([
      ...this.derived,
      ...this.members.flatMap((m) => [m.root, m.content]),
    ]);
    const rootHeld = (root: string) => held.has(root);
    return [
      ...new Set([
        ...this.derived,
        ...this.members.filter((m) => !rootHeld(m.root)).map((m) => m.content),
      ]),
    ]
      .filter((hash) => !held.has(hash) && (after === null || hash > after))
      .toSorted()
      .slice(0, limit);
  }

  async held(hashes: readonly string[]) {
    return new Set(
      this.refs.flatMap(({ hash }) =>
        hash && hashes.includes(hash) ? [hash] : [],
      ),
    );
  }

  async archived(contents: readonly string[]) {
    return this.members.filter(({ content }) => contents.includes(content));
  }

  async announce(hashes: readonly string[]) {
    this.announced.push(...hashes);
  }
}

export class FakeDerived extends DerivedContent {
  readonly dropped: string[] = [];
  constructor(private readonly store: InMemoryLifecycleStore) {
    super();
  }

  async drop(hashes: readonly string[]) {
    this.dropped.push(...hashes);
    for (const hash of hashes) {
      this.store.derived.delete(hash);
      this.store.members = this.store.members.filter((m) => m.root !== hash);
    }
  }
}
