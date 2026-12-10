import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Transactional } from '@nestjs-cls/transactional';
import { catalogConfig } from '../catalog.config.js';
import { cutoffs } from '../domain/lifecycle/lifecycle.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';

// hashes looked at in one read
const PAGE = 500;

export interface Swept {
  links: number;
  sets: number;
  items: number;
  refs: number;
  texts: number;
  // bytes no ref holds any more, announced
  hashes: number;
}

// What the hub lets go of (connectors-v3.md, §7), in the order each step
// frees the next, in one transaction so a failure leaves none of it:
// - links no full list confirmed within INSURANCE_DAYS, and the sets of
//   connections the same way, and those no connection has; a connector
//   with no sync runs to confirm them (confirms false) keeps its own
// - items no link has
// - ContentRefs no link names, once nothing has seen them for GC_GRACE_HOURS
//   (a run that says `have` about one is in that time, so it keeps)
// - texts no link names
// - bytes no ContentRef holds (alive or in its grace) are announced in the
//   outbox, in the same transaction. Processing takes it from there, after
//   the commit, and at least once: it looks again for a member of an archive
//   some ContentRef holds, drops their texts and tree (announcing the tree's
//   members the same way), tells the plugins and the index, and deletes the
//   bytes. A rollback here deletes nothing.
// Off with GC_ENABLED, whole: it's the access's end as much as the disk's.
@Injectable()
export class Lifecycle {
  constructor(
    private readonly store: LifecycleStore,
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

  // The hashes of the refs just removed that no other ref holds are told to
  // the outbox, in this transaction: what was made of the bytes, the archives'
  // members, and the bytes go after its commit, by processing, which sees
  // what catalog doesn't (a member of an archive that is held keeps its
  // bytes). Nothing is deleted here, so a rollback loses no bytes.
  private async letGo(released: readonly string[]) {
    const candidates = [...new Set(released)];
    const going: string[] = [];
    for (let i = 0; i < candidates.length; i += PAGE) {
      const page = candidates.slice(i, i + PAGE);
      const held = await this.store.held(page);
      going.push(...page.filter((hash) => !held.has(hash)));
    }
    if (going.length) await this.store.announce(going);
    return going.length;
  }
}
