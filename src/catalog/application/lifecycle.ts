import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Transactional } from '@nestjs-cls/transactional';
import { ContentHash } from '@app/kernel';
import { BlobStore } from '../../storage/contracts.js';
import { catalogConfig } from '../catalog.config.js';
import { cutoffs, unreferenced } from '../domain/lifecycle/lifecycle.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';
import { DerivedContent } from './lifecycle.ports.js';

// hashes looked at in one read
const PAGE = 500;
// hashes let go of in one pass: the rest is for the next, so one that has a
// lot to clean doesn't hold a transaction for long
const MAX_HASHES = 5_000;

export interface Swept {
  links: number;
  sets: number;
  items: number;
  refs: number;
  texts: number;
  // bytes and what was made of them, let go of
  hashes: number;
}

// What the hub lets go of (connectors-v3.md, §7), in the order each step
// frees the next, in one transaction so a failure leaves none of it:
// - links no full list confirmed within INSURANCE_DAYS, and the sets of
//   connections the same way, and those no connection has
// - items no link has
// - ContentRefs no link names, once nothing has seen them for GC_GRACE_HOURS
//   (a run that says `have` about one is in that time, so it keeps)
// - texts no link names
// - what was made of bytes that nothing refers to: a ContentRef (alive or
//   in its grace) or a member of an archive some ContentRef holds. Their
//   texts and trees go (processing's), the outbox says so (the index and
//   the plugins take their records out), and then the bytes.
// Off with GC_ENABLED, whole: it's the access's end as much as the disk's.
@Injectable()
export class Lifecycle {
  constructor(
    private readonly store: LifecycleStore,
    private readonly derived: DerivedContent,
    private readonly blobs: BlobStore,
    @Inject(catalogConfig.KEY)
    private readonly config: ConfigType<typeof catalogConfig>,
  ) {}

  // null when it's off
  @Transactional()
  async run(now = new Date()): Promise<Swept | null> {
    if (!this.config.gcEnabled) return null;
    const { insurance, grace } = cutoffs(now, this.config);

    const closed = await this.store.closeUnconfirmed(insurance);
    const sets = closed.sets + (await this.store.removeUnusedSets(grace));
    const items = await this.store.removeUnlinkedItems();
    const released = await this.store.removeUnlinkedRefs(grace, now);
    const texts = await this.store.removeUnnamedTexts(grace);
    const hashes = await this.letGo(released);
    return {
      links: closed.links,
      sets,
      items,
      refs: released.length,
      texts,
      hashes,
    };
  }

  // The hashes of the refs just removed and the orphans of what was made of
  // bytes (a pass that failed before leaves some, the refs of ones that went
  // are gone), those among them nothing refers to
  private async letGo(released: readonly string[]) {
    const dead = new Set<string>();
    for (let i = 0; i < released.length; i += PAGE)
      for (const hash of await this.unreferenced(released.slice(i, i + PAGE)))
        dead.add(hash);
    let after: string | null = null;
    while (dead.size < MAX_HASHES) {
      const page = await this.store.orphans(after, PAGE);
      for (const hash of await this.unreferenced(page)) dead.add(hash);
      if (page.length < PAGE) break;
      after = page[page.length - 1];
    }
    // asked once more, as late as it goes: a run that came for the bytes
    // since keeps them (it commits on its own, this reads what it has)
    const gone = [...dead];
    const kept = await this.heldAmong(gone);
    const going = gone.filter((hash) => !kept.has(hash));
    if (!going.length) return 0;
    await this.derived.drop(going);
    await this.store.announce(going);
    // after what points to them, so a failure in between leaves bytes, not
    // a text or a tree with none
    for (const hash of going) await this.blobs.delete(ContentHash.parse(hash));
    return going.length;
  }

  private async heldAmong(hashes: readonly string[]) {
    const held = new Set<string>();
    for (let i = 0; i < hashes.length; i += PAGE)
      for (const hash of await this.store.held(hashes.slice(i, i + PAGE)))
        held.add(hash);
    return held;
  }

  private async unreferenced(candidates: readonly string[]) {
    if (!candidates.length) return [];
    const held = await this.store.held(candidates);
    const rest = candidates.filter((hash) => !held.has(hash));
    if (!rest.length) return [];
    const archived = await this.store.archived(rest);
    const roots = await this.store.held([
      ...new Set(archived.map((a) => a.root)),
    ]);
    return unreferenced(rest, held, archived, roots);
  }
}
