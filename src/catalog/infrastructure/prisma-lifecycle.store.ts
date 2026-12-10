import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash } from '@app/kernel';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { CONTENT_UNREFERENCED, type RunEvent } from '../domain/events.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';

// Catalog's own tables only: what was made of bytes is processing's, which
// hears of the bytes let go by the outbox.
@Injectable()
export class PrismaLifecycleStore extends LifecycleStore {
  constructor(
    @InjectTransactionHost() private readonly txHost: PrismaTxHost,
    private readonly outbox: Outbox,
  ) {
    super();
  }

  private get tx() {
    return this.txHost.tx;
  }

  // a connector that doesn't confirm (no sync runs: what a user put there
  // stays till they take it away) has its connections left alone
  async closeUnconfirmed(before: Date) {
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
  async removeUnusedSets(before: Date) {
    const { count } = await this.tx.itemSet.deleteMany({
      where: { connections: { none: {} }, createdAt: { lt: before } },
    });
    return count;
  }

  async removeUnlinkedItems() {
    const { count } = await this.tx.item.deleteMany({
      where: { links: { none: {} } },
    });
    return count;
  }

  async removeUnlinkedRefs(before: Date, now: Date) {
    const rows = await this.tx.$queryRaw<{ hash: string | null }[]>`
      DELETE FROM "ContentRef" cr
      WHERE cr."lastSeenAt" < ${before}
        AND (cr."leaseUntil" IS NULL OR cr."leaseUntil" < ${now})
        AND NOT EXISTS (
          SELECT 1 FROM "Link" l WHERE l."contentRefId" = cr.id)
      RETURNING cr.hash`;
    return rows.flatMap(({ hash }) => (hash === null ? [] : [hash]));
  }

  async removeUnnamedTexts(before: Date) {
    return this.tx.$executeRaw`
      DELETE FROM "Text" t
      WHERE t."createdAt" < ${before}
        AND NOT EXISTS (
          SELECT 1 FROM "Link" l WHERE l."textHash" = t.hash)`;
  }

  async held(hashes: readonly string[]) {
    if (!hashes.length) return new Set<string>();
    const rows = await this.tx.contentRef.findMany({
      where: { hash: { in: [...hashes] } },
      select: { hash: true },
      distinct: ['hash'],
    });
    return new Set(rows.flatMap(({ hash }) => (hash === null ? [] : [hash])));
  }

  async announce(hashes: readonly string[]) {
    await this.outbox.add<RunEvent['payload']>(
      this.tx,
      hashes.map((hash): RunEvent => ({
        topic: CONTENT_UNREFERENCED,
        payload: { hash: hash as ContentHash },
      })),
    );
  }
}
