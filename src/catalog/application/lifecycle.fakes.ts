import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';

// In-memory port of Lifecycle for its unit tests: the ContentRefs as a plain
// list. The rules in SQL (what is closed, removed, held) are the e2e spec's,
// test/lifecycle.e2e-spec.ts.

export interface FakeRef {
  hash: string | null;
  linked: boolean;
  lastSeenAt: Date;
  leaseUntil?: Date;
}

export class InMemoryLifecycleStore extends LifecycleStore {
  readonly refs: FakeRef[] = [];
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

  async held(hashes: readonly string[]) {
    return new Set(
      this.refs.flatMap(({ hash }) =>
        hash && hashes.includes(hash) ? [hash] : [],
      ),
    );
  }

  async announce(hashes: readonly string[]) {
    this.announced.push(...hashes);
  }
}
