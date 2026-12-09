import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash } from '@app/kernel';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { CONTENT_UNREFERENCED, type RunEvent } from '../domain/events.js';
import type { Archived } from '../domain/lifecycle/lifecycle.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';

// Reads processing's Representation, Unpacking and Member to tell what was
// made of bytes: the one place catalog does, for the refcount (events.ts:
// "their archives' members counted"). Taking it away is processing's.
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

  async closeUnconfirmed(before: Date) {
    const links = await this.tx.link.deleteMany({
      where: { connectionId: { not: null }, confirmedAt: { lt: before } },
    });
    const sets = await this.tx.connectionSet.deleteMany({
      where: { confirmedAt: { lt: before } },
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

  async orphans(after: string | null, limit: number) {
    const rows = await this.tx.$queryRaw<{ hash: string }[]>`
      SELECT c.hash FROM (
        SELECT hash FROM "Representation"
        UNION
        SELECT hash FROM "Unpacking"
        UNION
        SELECT m.content FROM "Member" m
        WHERE m.content IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM "ContentRef" cr WHERE cr.hash = m.hash)
      ) c
      WHERE (${after}::text IS NULL OR c.hash > ${after}::text)
        AND NOT EXISTS (SELECT 1 FROM "ContentRef" cr WHERE cr.hash = c.hash)
      ORDER BY c.hash
      LIMIT ${limit}`;
    return rows.map(({ hash }) => hash);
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

  async archived(contents: readonly string[]) {
    if (!contents.length) return [];
    const rows = await this.tx.member.findMany({
      where: { content: { in: [...contents] } },
      select: { content: true, hash: true },
    });
    return rows.map(({ content, hash }): Archived => ({
      content: content!,
      root: hash,
    }));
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
