import { randomUUID } from 'node:crypto';
import type { Json } from '@app/kernel';
import {
  CONTENT_REFERENCED,
  TEXT_REFERENCED,
  type RunEvent,
} from '../domain/events.js';
import type { Deferred, FailInput } from '../domain/run/finish.js';
import type { Place } from '../domain/run/item.js';
import { leaseFree } from '../domain/run/lease.js';
import {
  RunStore,
  type ContentRefRow,
  type LinkRow,
} from '../domain/run/run.store.js';
import { ConnectionFacts, RunLog } from './run.ports.js';

// In-memory ports of RunWriter for its unit tests: the tables as plain
// maps, the same rules of trees and leases the Postgres store keeps.

export interface FakeLink extends LinkRow {
  id: string;
  connectionId: string | null;
  setId: string | null;
  confirmedRunId: string | null;
  confirmedAt: Date;
}

export interface FakeRef extends ContentRefRow {
  space: string;
  contentId: string;
  size: number | null;
  lastSeenAt: Date;
}

export class InMemoryRunStore extends RunStore {
  readonly itemIds = new Map<string, string>(); // space\0key → id
  links: FakeLink[] = [];
  readonly texts = new Map<string, string>();
  readonly refs: FakeRef[] = [];
  readonly sets = new Map<string, string>(); // space\0key → id
  readonly connectionSets: {
    connectionId: string;
    scope: string;
    setId: string;
    confirmedAt: Date;
  }[] = [];
  readonly pending = new Map<string, Deferred[]>();
  readonly events: RunEvent[] = [];

  keyOf(itemId: string) {
    for (const [k, id] of this.itemIds)
      if (id === itemId) return k.split('\0')[1];
    return undefined;
  }

  // the connection's links, by their items' keys
  linksOf(connectionId: string) {
    return new Map(
      this.links
        .filter((l) => l.connectionId === connectionId)
        .map((l) => [this.keyOf(l.itemId)!, l]),
    );
  }

  async items(space: string, keys: string[]) {
    for (const key of keys)
      if (!this.itemIds.has(`${space}\0${key}`))
        this.itemIds.set(`${space}\0${key}`, randomUUID());
    return this.findItems(space, keys);
  }

  async findItems(space: string, keys: string[]) {
    const found = new Map<string, string>();
    for (const key of keys) {
      const id = this.itemIds.get(`${space}\0${key}`);
      if (id) found.set(key, id);
    }
    return found;
  }

  async places(connectionId: string, itemIds: string[]) {
    const places = new Map<string, Place>();
    for (const l of this.links)
      if (l.connectionId === connectionId && itemIds.includes(l.itemId))
        places.set(l.itemId, {
          itemId: l.itemId,
          type: l.type,
          rootId: l.rootId,
        });
    return places;
  }

  async countLinks(connectionId: string) {
    return this.links.filter((l) => l.connectionId === connectionId).length;
  }

  async saveLinks(
    connectionId: string,
    runId: string,
    rows: LinkRow[],
    at: Date,
  ) {
    for (const row of rows) {
      const had = this.links.find(
        (l) => l.connectionId === connectionId && l.itemId === row.itemId,
      );
      if (had) Object.assign(had, row, { confirmedRunId: runId });
      else
        this.links.push({
          ...row,
          id: randomUUID(),
          connectionId,
          setId: null,
          confirmedRunId: runId,
          confirmedAt: at,
        });
    }
  }

  async saveTexts(texts: { hash: string; body: string }[]) {
    for (const { hash, body } of texts) {
      if (this.texts.has(hash)) continue;
      this.texts.set(hash, body);
      this.events.push({ topic: TEXT_REFERENCED, payload: { hash } as never });
    }
  }

  async contentRefs(space: string, contentIds: string[]) {
    const found = new Map<string, ContentRefRow>();
    for (const contentId of contentIds) {
      let ref = this.refs.find(
        (r) => r.space === space && r.contentId === contentId,
      );
      if (!ref) {
        ref = {
          id: randomUUID(),
          space,
          contentId,
          hash: null,
          size: null,
          runId: null,
          until: null,
          lastSeenAt: new Date(),
        };
        this.refs.push(ref);
      }
      found.set(contentId, { ...ref });
    }
    return found;
  }

  // the connection's links under an item (or all of them), at any depth
  private under(connectionId: string, itemId: string | null) {
    const mine = this.links.filter((l) => l.connectionId === connectionId);
    if (itemId === null) return mine;
    const found: FakeLink[] = [];
    let parents = new Set([itemId]);
    while (parents.size) {
      const next = mine.filter(
        (l) => l.parentId && parents.has(l.parentId) && !found.includes(l),
      );
      found.push(...next);
      parents = new Set(next.map((l) => l.itemId));
    }
    return found;
  }

  private drop(gone: FakeLink[]) {
    this.links = this.links.filter((l) => !gone.includes(l));
    return gone.length;
  }

  async removeLinks(connectionId: string, itemIds: string[]) {
    const own = this.links.filter(
      (l) => l.connectionId === connectionId && itemIds.includes(l.itemId),
    );
    return this.drop([
      ...own,
      ...own.flatMap((l) => this.under(connectionId, l.itemId)),
    ]);
  }

  async completeScope(
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
    at: Date,
  ) {
    const children = this.links.filter(
      (l) => l.connectionId === connectionId && l.parentId === scopeItemId,
    );
    const gone = children.filter((l) => l.confirmedRunId !== runId);
    for (const l of children)
      if (l.confirmedRunId === runId) l.confirmedAt = at;
    return this.drop([
      ...gone,
      ...gone.flatMap((l) => this.under(connectionId, l.itemId)),
    ]);
  }

  async closeScope(connectionId: string, scopeItemId: string | null) {
    if (scopeItemId === null) return this.removeUnder(connectionId, null);
    return this.removeLinks(connectionId, [scopeItemId]);
  }

  async removeUnder(connectionId: string, scopeItemId: string | null) {
    return this.drop(this.under(connectionId, scopeItemId));
  }

  async confirmAll(connectionId: string, at: Date) {
    for (const l of this.links)
      if (l.connectionId === connectionId) l.confirmedAt = at;
    for (const s of this.connectionSets)
      if (s.connectionId === connectionId) s.confirmedAt = at;
  }

  private ref(id: string) {
    return this.refs.find((r) => r.id === id)!;
  }

  async takeLease(refId: string, runId: string, until: Date, now: Date) {
    const ref = this.ref(refId);
    if (ref.hash || !leaseFree(ref, runId, now)) return false;
    Object.assign(ref, { runId, until });
    return true;
  }

  async renewLease(refId: string, runId: string, until: Date) {
    const ref = this.ref(refId);
    if (ref.runId === runId && !ref.hash) ref.until = until;
  }

  async releaseLeases(runId: string) {
    for (const ref of this.refs)
      if (ref.runId === runId) Object.assign(ref, { runId: null, until: null });
  }

  async storeContent(refId: string, hash: string, size: number, at: Date) {
    const ref = this.ref(refId);
    if (ref.hash) return false;
    Object.assign(ref, {
      hash,
      size,
      runId: null,
      until: null,
      lastSeenAt: at,
    });
    this.events.push({ topic: CONTENT_REFERENCED, payload: { hash } as never });
    return true;
  }

  async seen(refIds: string[], at: Date) {
    for (const id of refIds) this.ref(id).lastSeenAt = at;
  }

  async bytesOf(space: string) {
    return this.refs
      .filter((r) => r.space === space && this.isNamed(r.id))
      .reduce((sum, r) => sum + (r.size ?? 0), 0);
  }

  async named(refId: string) {
    return this.isNamed(refId);
  }

  private isNamed(refId: string) {
    return this.links.some((l) => l.contentRefId === refId);
  }

  async findSet(space: string, key: string) {
    return this.sets.get(`${space}\0${key}`) ?? null;
  }

  async registerSet(
    space: string,
    key: string,
    connectionId: string,
    scopeItemId: string | null,
    runId: string,
  ) {
    const had = await this.findSet(space, key);
    if (had) return had;
    const setId = randomUUID();
    this.sets.set(`${space}\0${key}`, setId);
    for (const l of this.under(connectionId, scopeItemId))
      if (l.confirmedRunId === runId)
        this.links.push({ ...l, id: randomUUID(), connectionId: null, setId });
    return setId;
  }

  async useSet(connectionId: string, scope: string, setId: string, at: Date) {
    const had = this.connectionSets.find(
      (s) => s.connectionId === connectionId && s.scope === scope,
    );
    if (had) Object.assign(had, { setId, confirmedAt: at });
    else
      this.connectionSets.push({ connectionId, scope, setId, confirmedAt: at });
  }

  async dropSets(connectionId: string, scope: string) {
    for (let i = this.connectionSets.length - 1; i >= 0; i--) {
      const s = this.connectionSets[i];
      if (s.connectionId === connectionId && (!scope || s.scope === scope))
        this.connectionSets.splice(i, 1);
    }
  }

  async defer(runId: string, step: Deferred) {
    const steps = (this.pending.get(runId) ?? []).filter(
      (s) => !(s.kind === step.kind && s.scope === step.scope),
    );
    this.pending.set(runId, [...steps, step]);
  }

  async deferred(runId: string) {
    return this.pending.get(runId) ?? [];
  }

  async forget(runId: string) {
    this.pending.delete(runId);
  }

  // the links a connection reads through its sets, by their items' keys
  setLinksOf(connectionId: string) {
    const setIds = new Set(
      this.connectionSets
        .filter((s) => s.connectionId === connectionId)
        .map((s) => s.setId),
    );
    return new Map(
      this.links
        .filter((l) => l.setId && setIds.has(l.setId))
        .map((l) => [this.keyOf(l.itemId)!, l]),
    );
  }
}

export class InMemoryConnections extends ConnectionFacts {
  readonly rejected = new Set<string>();
  readonly epochs = new Map<string, number>();
  readonly states = new Map<string, { state: Json; expiresAt?: Date }>();

  async reject(connectionId: string) {
    this.rejected.add(connectionId);
    await this.touch(connectionId);
  }

  async touch(connectionId: string) {
    this.epochs.set(connectionId, (this.epochs.get(connectionId) ?? 0) + 1);
  }

  async finished(
    connectionId: string,
    facts: { state: Json; expiresAt?: Date },
  ) {
    this.states.set(connectionId, facts);
    await this.touch(connectionId);
  }
}

export class InMemoryRunLog extends RunLog {
  readonly counts = new Map<
    string,
    { upserts: number; blobs: number; bytes: number }
  >();
  readonly failures: (FailInput & { runId: string })[] = [];
  readonly expected = new Map<string, number | undefined>();

  async count(
    runId: string,
    counts: { upserts?: number; blobs?: number; bytes?: number },
  ) {
    const had = this.counts.get(runId) ?? { upserts: 0, blobs: 0, bytes: 0 };
    this.counts.set(runId, {
      upserts: had.upserts + (counts.upserts ?? 0),
      blobs: had.blobs + (counts.blobs ?? 0),
      bytes: had.bytes + (counts.bytes ?? 0),
    });
  }

  async failed(runId: string, fail: FailInput) {
    this.failures.push({ runId, ...fail });
  }

  async finished(runId: string, { expected }: { expected?: number }) {
    this.expected.set(runId, expected);
  }
}
