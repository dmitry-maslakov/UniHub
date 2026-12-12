import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash, Json } from '@app/kernel';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  CONTENT_REFERENCED,
  TEXT_REFERENCED,
  type RunEvent,
} from '../domain/events.js';
import type { Deferred } from '../domain/run/finish.js';
import type { Place } from '../domain/run/item.js';
import type { Lease } from '../domain/run/lease.js';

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

const json = (value: LinkRow['meta']) =>
  value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);

const columns = (row: LinkRow) => ({
  parentId: row.parentId,
  rootId: row.rootId,
  type: row.type,
  title: row.title,
  url: row.url,
  mime: row.mime,
  size: row.size === null ? null : BigInt(row.size),
  publishedAt: row.publishedAt,
  sourceUpdatedAt: row.sourceUpdatedAt,
  meta: json(row.meta),
  attrs: json(row.attrs),
  textHash: row.textHash,
  contentRefId: row.contentRefId,
});

// The connection's links under the items `roots` (their children, theirs,
// and so on), as a recursive CTE; UNION, so a cycle of parents ends
const under = (connectionId: string, roots: Prisma.Sql) => Prisma.sql`
  WITH RECURSIVE under AS (
    SELECT id, "itemId" FROM "Link"
    WHERE "connectionId" = ${connectionId} AND "parentId" IN (${roots})
    UNION
    SELECT l.id, l."itemId" FROM "Link" l
    JOIN under u ON l."parentId" = u."itemId"
    WHERE l."connectionId" = ${connectionId}
  )`;

// the connection's links of `scope` and all under them
const andUnder = (connectionId: string, itemIds: string[]) => Prisma.sql`
  ${under(connectionId, Prisma.sql`SELECT unnest(${itemIds}::text[])`)}
  DELETE FROM "Link"
  WHERE id IN (SELECT id FROM under)
    OR ("connectionId" = ${connectionId} AND "itemId" = ANY(${itemIds}::text[]))`;

// Where a run's writes go: items, links, texts, content refs and sets, by
// the hub's ids. "Under" an item is every link of the connection below it
// by parents, at any depth; under no item (null), the whole connection.
// Writes go through the transaction of the unit of work they're in.
@Injectable()
export class RunStore {
  constructor(
    @InjectTransactionHost() private readonly txHost: PrismaTxHost,
    private readonly outbox: Outbox,
  ) {}

  private get tx() {
    return this.txHost.tx;
  }

  async items(space: string, keys: string[]) {
    if (keys.length)
      await this.tx.item.createMany({
        data: keys.map((key) => ({ space, key })),
        skipDuplicates: true,
      });
    return this.findItems(space, keys);
  }

  async findItems(space: string, keys: string[]) {
    if (!keys.length) return new Map<string, string>();
    const rows = await this.tx.item.findMany({
      where: { space, key: { in: keys } },
      select: { id: true, key: true },
    });
    return new Map(rows.map(({ id, key }) => [key, id]));
  }

  async places(connectionId: string, itemIds: string[]) {
    if (!itemIds.length) return new Map<string, Place>();
    const rows = await this.tx.link.findMany({
      where: { connectionId, itemId: { in: itemIds } },
      select: { itemId: true, type: true, rootId: true },
    });
    return new Map(rows.map((row) => [row.itemId, row]));
  }

  countLinks(connectionId: string) {
    return this.tx.link.count({ where: { connectionId } });
  }

  async saveLinks(
    connectionId: string,
    runId: string,
    rows: LinkRow[],
    at: Date,
  ) {
    for (const row of rows)
      await this.tx.link.upsert({
        where: { connectionId_itemId: { connectionId, itemId: row.itemId } },
        create: {
          ...columns(row),
          itemId: row.itemId,
          connectionId,
          confirmedRunId: runId,
          confirmedAt: at,
        },
        update: { ...columns(row), confirmedRunId: runId },
      });
  }

  // a text kept the first time tells the outbox (TEXT_REFERENCED)
  async saveTexts(texts: { hash: string; body: string }[]) {
    if (!texts.length) return;
    const made = await this.tx.text.createManyAndReturn({
      data: texts,
      skipDuplicates: true,
      select: { hash: true },
    });
    if (made.length)
      await this.outbox.add<RunEvent['payload']>(
        this.tx,
        made.map(({ hash }): RunEvent => ({
          topic: TEXT_REFERENCED,
          payload: { hash: hash as ContentHash },
        })),
      );
  }

  async contentRefs(space: string, contentIds: string[]) {
    const found = new Map<string, ContentRefRow>();
    if (!contentIds.length) return found;
    await this.tx.contentRef.createMany({
      data: contentIds.map((contentId) => ({ space, contentId })),
      skipDuplicates: true,
    });
    const rows = await this.tx.contentRef.findMany({
      where: { space, contentId: { in: contentIds } },
    });
    for (const row of rows)
      found.set(row.contentId, {
        id: row.id,
        hash: row.hash,
        runId: row.leaseRunId,
        until: row.leaseUntil,
      });
    return found;
  }

  removeLinks(connectionId: string, itemIds: string[]) {
    if (!itemIds.length) return Promise.resolve(0);
    return this.tx.$executeRaw(andUnder(connectionId, itemIds));
  }

  async completeScope(
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
    at: Date,
  ) {
    const children = Prisma.sql`"connectionId" = ${connectionId}
      AND "parentId" IS NOT DISTINCT FROM ${scopeItemId}::text`;
    const gone = await this.tx.$executeRaw`
      WITH RECURSIVE gone AS (
        SELECT id, "itemId" FROM "Link"
        WHERE ${children}
          AND "confirmedRunId" IS DISTINCT FROM ${runId}
        UNION
        SELECT l.id, l."itemId" FROM "Link" l
        JOIN gone g ON l."parentId" = g."itemId"
        WHERE l."connectionId" = ${connectionId}
      )
      DELETE FROM "Link" WHERE id IN (SELECT id FROM gone)`;
    await this.tx.$executeRaw`
      UPDATE "Link" SET "confirmedAt" = ${at}
      WHERE ${children} AND "confirmedRunId" = ${runId}`;
    return gone;
  }

  async closeScope(connectionId: string, scopeItemId: string | null) {
    if (scopeItemId === null) return this.removeUnder(connectionId, null);
    return this.removeLinks(connectionId, [scopeItemId]);
  }

  async removeUnder(connectionId: string, scopeItemId: string | null) {
    if (scopeItemId === null)
      return (await this.tx.link.deleteMany({ where: { connectionId } })).count;
    return this.tx.$executeRaw`
      ${under(connectionId, Prisma.sql`${scopeItemId}`)}
      DELETE FROM "Link" WHERE id IN (SELECT id FROM under)`;
  }

  async confirmAll(connectionId: string, at: Date) {
    await this.tx.link.updateMany({
      where: { connectionId },
      data: { confirmedAt: at },
    });
    await this.tx.connectionSet.updateMany({
      where: { connectionId },
      data: { confirmedAt: at },
    });
  }

  // one statement, so two runs asking at once can't both take it
  async takeLease(refId: string, runId: string, until: Date, now: Date) {
    const { count } = await this.tx.contentRef.updateMany({
      where: {
        id: refId,
        hash: null,
        OR: [
          { leaseRunId: runId },
          { leaseUntil: null },
          { leaseUntil: { lte: now } },
        ],
      },
      data: { leaseUntil: until, leaseRunId: runId },
    });
    return count > 0;
  }

  async renewLease(refId: string, runId: string, until: Date) {
    await this.tx.contentRef.updateMany({
      where: { id: refId, leaseRunId: runId, hash: null },
      data: { leaseUntil: until },
    });
  }

  async releaseLeases(runId: string) {
    await this.tx.contentRef.updateMany({
      where: { leaseRunId: runId },
      data: { leaseUntil: null, leaseRunId: null },
    });
  }

  async storeContent(refId: string, hash: string, size: number, at: Date) {
    const { count } = await this.tx.contentRef.updateMany({
      where: { id: refId, hash: null },
      data: {
        hash,
        size: BigInt(size),
        leaseUntil: null,
        leaseRunId: null,
        lastSeenAt: at,
      },
    });
    if (count) {
      const event: RunEvent = {
        topic: CONTENT_REFERENCED,
        payload: { hash: hash as ContentHash },
      };
      await this.outbox.add<RunEvent['payload']>(this.tx, [event]);
    }
    return count > 0;
  }

  async seen(refIds: string[], at: Date) {
    if (refIds.length)
      await this.tx.contentRef.updateMany({
        where: { id: { in: refIds } },
        data: { lastSeenAt: at },
      });
  }

  async bytesOf(space: string) {
    const { _sum } = await this.tx.contentRef.aggregate({
      where: { space, links: { some: {} } },
      _sum: { size: true },
    });
    return Number(_sum.size ?? 0);
  }

  async named(refId: string) {
    return !!(await this.tx.link.findFirst({
      where: { contentRefId: refId },
      select: { id: true },
    }));
  }

  async findSet(space: string, key: string) {
    const set = await this.tx.itemSet.findUnique({
      where: { space_key: { space, key } },
      select: { id: true },
    });
    return set?.id ?? null;
  }

  async registerSet(
    space: string,
    key: string,
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
  ) {
    const made = await this.tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "ItemSet" (id, space, key)
      VALUES (gen_random_uuid()::text, ${space}, ${key})
      ON CONFLICT (space, key) DO NOTHING
      RETURNING id`;
    // another run registered it first: by the owner rule, the same items
    if (!made.length) return (await this.findSet(space, key))!;
    const setId = made[0].id;
    const members =
      scopeItemId === null
        ? Prisma.sql`SELECT id FROM "Link" WHERE "connectionId" = ${connectionId}`
        : Prisma.sql`${under(connectionId, Prisma.sql`${scopeItemId}`)}
            SELECT id FROM under`;
    await this.tx.$executeRaw`
      WITH members AS (${members})
      INSERT INTO "Link" (id, "itemId", "setId", "parentId", "rootId", type,
        title, url, mime, size, "publishedAt", "sourceUpdatedAt", meta, attrs,
        "textHash", "contentRefId", "confirmedRunId", "confirmedAt",
        "updatedAt")
      SELECT gen_random_uuid()::text, "itemId", ${setId}, "parentId",
        "rootId", type, title, url, mime, size, "publishedAt",
        "sourceUpdatedAt", meta, attrs, "textHash", "contentRefId",
        "confirmedRunId", "confirmedAt", now()
      FROM "Link"
      WHERE id IN (SELECT id FROM members) AND "confirmedRunId" = ${runId}`;
    return setId;
  }

  async useSet(connectionId: string, scope: string, setId: string, at: Date) {
    await this.tx.connectionSet.upsert({
      where: { connectionId_scope: { connectionId, scope } },
      create: { connectionId, scope, setId, confirmedAt: at },
      update: { setId, confirmedAt: at },
    });
  }

  async dropSets(connectionId: string, scope: string) {
    await this.tx.connectionSet.deleteMany({
      where: { connectionId, ...(scope && { scope }) },
    });
  }

  async defer(runId: string, step: Deferred) {
    const key = step.kind === 'set' ? step.key : null;
    await this.tx.runDeferred.upsert({
      where: {
        runId_kind_scope: { runId, kind: step.kind, scope: step.scope },
      },
      create: { runId, kind: step.kind, scope: step.scope, key },
      update: { key, createdAt: new Date() },
    });
  }

  async deferred(runId: string) {
    const rows = await this.tx.runDeferred.findMany({
      where: { runId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(({ kind, scope, key }): Deferred =>
      kind === 'set' ? { kind, scope, key: key! } : { kind: 'complete', scope },
    );
  }

  async forget(runId: string) {
    await this.tx.runDeferred.deleteMany({ where: { runId } });
  }
}
