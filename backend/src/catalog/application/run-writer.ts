import { createHash } from 'node:crypto';
import { Readable, Transform, pipeline } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Transactional } from '@nestjs-cls/transactional';
import { MediaType } from '@app/kernel';
import { BlobStore, ContentTooLargeError } from '../../storage/contracts.js';
import { catalogConfig } from '../catalog.config.js';
import {
  ContentHashMismatchError,
  ContentLeasedError,
  InvalidItemError,
  QuotaError,
  UnknownParentError,
} from '../domain/run/errors.js';
import {
  checkState,
  MAX_MESSAGE,
  type FailInput,
  type FinishInput,
} from '../domain/run/finish.js';
import {
  checkBatch,
  MAX_BATCH,
  rootOf,
  type ItemInput,
  type Place,
} from '../domain/run/item.js';
import {
  leaseUntil,
  RENEW_MS,
  type ContentAnswer,
} from '../domain/run/lease.js';
import type { RunCtx } from '../domain/run/run-ctx.js';
import { ConnectionFacts, RunLog } from '../infrastructure/run-facts.js';
import { RunStore, type LinkRow } from '../infrastructure/run.store.js';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const unique = (values: Iterable<string>) => [...new Set(values)];

// What a run writes (connectors-v3.md, §4, §7, §8), whichever way it comes
// in: a transport or a builtin connector calls these with the run's
// RunCtx. Everything touches the run's connection alone, in its space.
// Complete and the registering of a set wait for Finish, which applies
// them only to a run that wasn't partial.
@Injectable()
export class RunWriter {
  constructor(
    private readonly store: RunStore,
    private readonly connections: ConnectionFacts,
    private readonly log: RunLog,
    private readonly blobs: BlobStore,
    @Inject(catalogConfig.KEY)
    private readonly config: ConfigType<typeof catalogConfig>,
  ) {}

  // Items as the connection sees them: an item by its key in the space, a
  // link of the connection to it holding what's the connection's to see.
  // A parent comes earlier in the batch or in a run before; the run
  // confirms each link it writes
  @Transactional()
  async upsert(ctx: RunCtx, items: readonly ItemInput[]) {
    checkBatch(items);
    if (!items.length) return;
    const ids = await this.store.items(
      ctx.space,
      items.map((i) => i.key),
    );
    const places = await this.parents(ctx, items);
    if (!ctx.trusted) await this.withinItems(ctx, ids);
    const bytesBefore = ctx.trusted ? 0 : await this.store.bytesOf(ctx.space);

    const texts = new Map<string, string>();
    for (const { text } of items)
      if (text !== undefined) texts.set(sha256(text), text);
    await this.store.saveTexts(
      [...texts].map(([hash, body]) => ({ hash, body })),
    );
    const refs = await this.store.contentRefs(
      ctx.space,
      unique(items.flatMap((i) => (i.contentId ? [i.contentId] : []))),
    );

    const rows: LinkRow[] = [];
    for (const item of items) {
      const itemId = ids.get(item.key)!;
      const parent =
        item.parent === undefined ? null : places.get(item.parent)!;
      const rootId = rootOf({ itemId, type: item.type }, parent, ctx.topType);
      places.set(item.key, { itemId, type: item.type, rootId });
      rows.push({
        itemId,
        parentId: parent?.itemId ?? null,
        rootId,
        type: item.type,
        title: item.title ?? '',
        url: item.url ?? null,
        // its essence, as everything that reads a link takes it; a portal's
        // type that is none is unknown
        mime: MediaType.safeParse(item.mime).data ?? null,
        size: item.size ?? null,
        publishedAt: item.publishedAt ?? null,
        sourceUpdatedAt: item.updatedAt ?? null,
        meta: item.meta ?? null,
        attrs: item.attrs ?? null,
        textHash: item.text === undefined ? null : sha256(item.text),
        contentRefId: item.contentId ? refs.get(item.contentId)!.id : null,
      });
    }
    await this.store.saveLinks(ctx.connectionId, ctx.runId, rows, new Date());
    if (!ctx.trusted) await this.withinBytes(ctx, bytesBefore);
    await this.log.count(ctx.runId, { upserts: items.length });
  }

  // the connection's links of these items go, and all under them
  @Transactional()
  async remove(ctx: RunCtx, keys: readonly string[]) {
    this.batchOf(keys, 'keys');
    const ids = await this.store.findItems(ctx.space, unique(keys));
    if (ids.size)
      await this.store.removeLinks(ctx.connectionId, [...ids.values()]);
  }

  // "The list under this parent is complete" ('' for the connection's
  // top): applied at Finish, unless the run is partial (§7)
  async complete(ctx: RunCtx, scope: string) {
    await this.store.defer(ctx.runId, { kind: 'complete', scope });
  }

  // Whether the hub has the bytes of these content ids (§4). The first run
  // to ask for bytes nobody has takes the lease and hears "missing", the
  // others "downloading" while it holds. A personal connection always
  // hears "missing": it learns nothing of what the hub has (§5)
  @Transactional()
  async have(
    ctx: RunCtx,
    contentIds: readonly string[],
  ): Promise<{ contentId: string; state: ContentAnswer }[]> {
    this.batchOf(contentIds, 'content ids');
    if (!ctx.trusted)
      return contentIds.map((contentId) => ({ contentId, state: 'missing' }));
    const now = new Date();
    const refs = await this.store.contentRefs(ctx.space, unique(contentIds));
    await this.store.seen(
      [...refs.values()].map((r) => r.id),
      now,
    );
    const answers = new Map<string, ContentAnswer>();
    for (const [contentId, ref] of refs)
      answers.set(
        contentId,
        ref.hash
          ? 'have'
          : (await this.store.takeLease(
                ref.id,
                ctx.runId,
                leaseUntil(now),
                now,
              ))
            ? 'missing'
            : 'downloading',
      );
    return contentIds.map((contentId) => ({
      contentId,
      state: answers.get(contentId)!,
    }));
  }

  // The bytes of a content id, as Have's "missing" asked for (§4): stored
  // by their sha256, if it's the one sent, the lease renewed while
  // they come and gone once they're in. Bytes the hub has already are
  // read through and dropped. A trusted run takes over another's lease
  // only once it ran out. A personal connection sends the bytes of its
  // items alone, an item naming the content id first: its quota counts
  // only the bytes some link names, so bytes no item names would be
  // stored outside it
  async putBlob(
    ctx: RunCtx,
    contentId: string,
    content: Readable,
    // the sha256 sent with the bytes; a function for one that comes after
    // them (a stream's last part), read once they are in
    sha?: string | (() => string | undefined),
  ) {
    let ref;
    try {
      ref = (await this.store.contentRefs(ctx.space, [contentId])).get(
        contentId,
      )!;
      if (!ctx.trusted && !(await this.store.named(ref.id)))
        throw new InvalidItemError([`${contentId}: no item names it`]);
      if (!ref.hash) await this.lease(ctx, ref.id, contentId);
    } catch (error) {
      content.destroy();
      throw error;
    }
    if (ref.hash) {
      content.resume();
      return { hash: ref.hash, stored: false };
    }
    const limit = ctx.trusted ? undefined : await this.bytesLeft(ctx, content);
    let put;
    try {
      put = await this.blobs.put(
        this.renewing(ctx, ref.id, content),
        limit,
        (hash) => {
          const sent = typeof sha === 'function' ? sha() : sha;
          if (sent !== undefined && sent.toLowerCase() !== hash)
            throw new ContentHashMismatchError(contentId);
        },
      );
    } catch (error) {
      if (error instanceof ContentTooLargeError && limit !== undefined)
        throw new QuotaError('bytes', this.config.personalMaxBytes);
      throw error;
    }
    await this.stored(ctx, ref.id, put.hash, put.size);
    return { hash: put.hash, stored: true };
  }

  // whether the space has the set (§4); never, to a personal connection
  async haveSet(ctx: RunCtx, key: string): Promise<'known' | 'unknown'> {
    if (!ctx.trusted) return 'unknown';
    return (await this.store.findSet(ctx.space, key)) ? 'known' : 'unknown';
  }

  // The connection reads the scope through the set from now on, the
  // scope's last set replaced (what the new one lacks is gone with it).
  // A set the space has is used at once, and the connection's own links
  // under the scope go; one it hasn't is made at Finish of what the run
  // sent under the scope, unless the run is partial. A scope the space has
  // no item for has none of the connection's links under it to go
  @Transactional()
  async useSet(ctx: RunCtx, scope: string, key: string) {
    const setId = await this.store.findSet(ctx.space, key);
    if (!setId) {
      await this.store.defer(ctx.runId, { kind: 'set', scope, key });
      return;
    }
    await this.store.useSet(ctx.connectionId, scope, setId, new Date());
    const scopeItemId = await this.scopeItem(ctx, scope);
    if (!scope || scopeItemId)
      await this.store.removeUnder(ctx.connectionId, scopeItemId);
    await this.connections.touch(ctx.connectionId);
  }

  // A source's fact about a scope (§7). A refused credential closes the
  // connection's access at once; "not found" or "forbidden" from a trusted
  // connector closes what's under the scope (the scope's own link with
  // it). An outage or a rate limit keeps access: the run's next try waits
  // till retryAfter
  @Transactional()
  async fail(ctx: RunCtx, fail: FailInput) {
    await this.log.failed(ctx.runId, {
      ...fail,
      message: fail.message?.slice(0, MAX_MESSAGE),
    });
    if (fail.code === 'auth') await this.connections.reject(ctx.connectionId);
    else if (
      ctx.trusted &&
      (fail.code === 'not_found' || fail.code === 'forbidden')
    ) {
      const scopeItemId = await this.scopeItem(ctx, fail.scope);
      if (fail.scope && !scopeItemId) return;
      await this.store.closeScope(ctx.connectionId, scopeItemId);
      await this.store.dropSets(ctx.connectionId, fail.scope);
      await this.connections.touch(ctx.connectionId);
    }
  }

  // The run's end: its state kept, what it left for Finish applied unless
  // it was partial, the leases it took on bytes it never sent freed
  @Transactional()
  async finish(ctx: RunCtx, finish: FinishInput) {
    const state = checkState(finish.state);
    const now = new Date();
    if (!finish.partial) {
      const steps = await this.store.deferred(ctx.runId);
      for (const step of steps.filter((s) => s.kind === 'complete'))
        await this.applyComplete(ctx, step.scope, now);
      for (const step of steps)
        if (step.kind === 'set') await this.applySet(ctx, step, now);
      if (finish.unchanged) await this.store.confirmAll(ctx.connectionId, now);
    }
    await this.store.forget(ctx.runId);
    await this.store.releaseLeases(ctx.runId);
    await this.connections.finished(ctx.connectionId, {
      state,
      expiresAt: finish.tokenExpiresAt,
    });
    await this.log.finished(ctx.runId, { expected: finish.expected });
    return { partial: finish.partial ?? false };
  }

  private async applyComplete(ctx: RunCtx, scope: string, at: Date) {
    const scopeItemId = await this.scopeItem(ctx, scope);
    // nothing was ever sent under a scope the space doesn't know
    if (scope && !scopeItemId) return;
    await this.store.completeScope(
      ctx.connectionId,
      scopeItemId,
      ctx.runId,
      at,
    );
  }

  private async applySet(
    ctx: RunCtx,
    { scope, key }: { scope: string; key: string },
    at: Date,
  ) {
    const scopeItemId = await this.scopeItem(ctx, scope);
    // nothing was sent under a scope the space doesn't know: no set of it
    if (scope && !scopeItemId) return;
    const setId = await this.store.registerSet(
      ctx.space,
      key,
      ctx.connectionId,
      scopeItemId,
      ctx.runId,
    );
    await this.store.useSet(ctx.connectionId, scope, setId, at);
    await this.store.removeUnder(ctx.connectionId, scopeItemId);
  }

  // the item of a scope's key, null for the connection's top ('') and for
  // a key the space doesn't have
  private async scopeItem(ctx: RunCtx, scope: string) {
    if (!scope) return null;
    return (await this.store.findItems(ctx.space, [scope])).get(scope) ?? null;
  }

  // where each parent the batch names is: earlier in it, or a link of the
  // connection from before
  private async parents(ctx: RunCtx, items: readonly ItemInput[]) {
    const earlier = new Set<string>();
    const before: string[] = [];
    for (const { key, parent } of items) {
      if (parent !== undefined && !earlier.has(parent)) before.push(parent);
      earlier.add(key);
    }
    const found = await this.store.findItems(ctx.space, unique(before));
    const linked = await this.store.places(ctx.connectionId, [
      ...found.values(),
    ]);
    const places = new Map<string, Place>();
    for (const [key, itemId] of found) {
      const place = linked.get(itemId);
      if (place) places.set(key, place);
    }
    // in the batch, a parent sent earlier than its child
    const seen = new Set<string>();
    for (const { key, parent } of items) {
      if (parent !== undefined && !seen.has(parent) && !places.has(parent))
        throw new UnknownParentError(key, parent);
      seen.add(key);
    }
    return places;
  }

  // a personal connection's links stay within its quota
  private async withinItems(ctx: RunCtx, ids: Map<string, string>) {
    const max = this.config.personalMaxItems;
    const linked = await this.store.places(ctx.connectionId, [...ids.values()]);
    const added = ids.size - linked.size;
    if (added && (await this.store.countLinks(ctx.connectionId)) + added > max)
      throw new QuotaError('items', max);
  }

  // A personal connection's items may name bytes its space still keeps
  // from a link taken away (the GC lets go of them only past its grace),
  // which count again once named: past the quota, the batch is refused and
  // its transaction undone. One that adds no bytes goes through, even over
  // a quota lowered since
  private async withinBytes(ctx: RunCtx, before: number) {
    const max = this.config.personalMaxBytes;
    const after = await this.store.bytesOf(ctx.space);
    if (after > max && after > before) throw new QuotaError('bytes', max);
  }

  // what's left of a personal connection's bytes, for this upload
  private async bytesLeft(ctx: RunCtx, content: Readable) {
    const left =
      this.config.personalMaxBytes - (await this.store.bytesOf(ctx.space));
    if (left > 0) return Math.min(left, this.blobs.maxBytes);
    content.destroy();
    throw new QuotaError('bytes', this.config.personalMaxBytes);
  }

  @Transactional()
  private async lease(ctx: RunCtx, refId: string, contentId: string) {
    const now = new Date();
    // a personal connection's ref is in its own space: no other run's
    // lease keeps it from its bytes
    const taken = await this.store.takeLease(
      refId,
      ctx.runId,
      leaseUntil(now),
      ctx.trusted ? now : new Date(8.64e15),
    );
    if (!taken) throw new ContentLeasedError(contentId);
  }

  @Transactional()
  private async stored(ctx: RunCtx, refId: string, hash: string, size: number) {
    const stored = await this.store.storeContent(refId, hash, size, new Date());
    if (stored) await this.log.count(ctx.runId, { blobs: 1, bytes: size });
  }

  // the content as it comes, the run's lease renewed at most every
  // RENEW_MS while it does
  private renewing(ctx: RunCtx, refId: string, content: Readable) {
    let renewed = Date.now();
    const store = this.store;
    const tap = new Transform({
      transform(chunk, _, done) {
        const now = Date.now();
        if (now - renewed >= RENEW_MS) {
          renewed = now;
          // a renewal that fails only shortens the lease
          store
            .renewLease(refId, ctx.runId, leaseUntil(new Date(now)))
            .catch(() => undefined);
        }
        done(null, chunk);
      },
    });
    return pipeline(content, tap, () => undefined);
  }

  private batchOf(values: readonly string[], what: string) {
    if (values.length > MAX_BATCH)
      throw new InvalidItemError([`at most ${MAX_BATCH} ${what} at a time`]);
    if (values.some((v) => !v))
      throw new InvalidItemError([`${what}: none empty`]);
  }
}
