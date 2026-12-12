import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  InjectTransactionHost,
  Transactional,
} from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash } from '@app/kernel';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { catalogConfig } from '../catalog.config.js';
import { CONTENT_UNREFERENCED, type RunEvent } from '../domain/events.js';

// hashes looked at in one read
const PAGE = 500;
const HOUR = 60 * 60 * 1000;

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
// Catalog's own tables only: what was made of bytes is processing's, which
// hears of the bytes let go by the outbox.
@Injectable()
export class Lifecycle {
  constructor(
    @InjectTransactionHost() private readonly txHost: PrismaTxHost,
    private readonly outbox: Outbox,
    @Inject(catalogConfig.KEY)
    private readonly config: ConfigType<typeof catalogConfig>,
  ) {}

  private get tx() {
    return this.txHost.tx;
  }

  // null when it's off
  @Transactional()
  async run(now = new Date()): Promise<Swept | null> {
    if (!this.config.gcEnabled) return null;
    // a link or a set no full list confirmed since (§7, the insurance), and
    // what nothing names kept this long yet
    const insurance = new Date(
      now.getTime() - this.config.insuranceDays * 24 * HOUR,
    );
    const grace = new Date(now.getTime() - this.config.gcGraceHours * HOUR);

    const closed = await this.closeUnconfirmed(insurance);
    const sets = closed.sets + (await this.removeUnusedSets(grace));
    const items = (
      await this.tx.item.deleteMany({ where: { links: { none: {} } } })
    ).count;
    const released = await this.removeUnlinkedRefs(grace, now);
    const texts = await this.tx.$executeRaw`
      DELETE FROM "Text" t
      WHERE t."createdAt" < ${grace}
        AND NOT EXISTS (
          SELECT 1 FROM "Link" l WHERE l."textHash" = t.hash)`;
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
      const held = await this.held(page);
      going.push(...page.filter((hash) => !held.has(hash)));
    }
    if (going.length)
      await this.outbox.add<RunEvent['payload']>(
        this.tx,
        going.map((hash): RunEvent => ({
          topic: CONTENT_UNREFERENCED,
          payload: { hash: hash as ContentHash },
        })),
      );
    return going.length;
  }

  // a connector that doesn't confirm (no sync runs: what a user put there
  // stays till they take it away) has its connections left alone
  private async closeUnconfirmed(before: Date) {
    const confirming = { connector: { confirms: true } };
    const links = await this.tx.link.deleteMany({
      where: { connection: { is: confirming }, confirmedAt: { lt: before } },
    });
    const sets = await this.tx.connectionSet.deleteMany({
      where: { connection: confirming, confirmedAt: { lt: before } },
    });
    return { links: links.count, sets: sets.count };
  }

  // their links go with them
  private async removeUnusedSets(before: Date) {
    const { count } = await this.tx.itemSet.deleteMany({
      where: { connections: { none: {} }, createdAt: { lt: before } },
    });
    return count;
  }

  private async removeUnlinkedRefs(before: Date, now: Date) {
    const rows = await this.tx.$queryRaw<{ hash: string | null }[]>`
      DELETE FROM "ContentRef" cr
      WHERE cr."lastSeenAt" < ${before}
        AND (cr."leaseUntil" IS NULL OR cr."leaseUntil" < ${now})
        AND NOT EXISTS (
          SELECT 1 FROM "Link" l WHERE l."contentRefId" = cr.id)
      RETURNING cr.hash`;
    return rows.flatMap(({ hash }) => (hash === null ? [] : [hash]));
  }

  private async held(hashes: readonly string[]) {
    if (!hashes.length) return new Set<string>();
    const rows = await this.tx.contentRef.findMany({
      where: { hash: { in: [...hashes] } },
      select: { hash: true },
      distinct: ['hash'],
    });
    return new Set(rows.flatMap(({ hash }) => (hash === null ? [] : [hash])));
  }
}
