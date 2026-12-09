import { createHash, randomUUID } from 'node:crypto';
import { stableHash, type BlobData, type HubReason } from '@app/connector-kit';
import type { Json } from '@app/kernel';
import type {
  ConnectsSource,
  ContentState,
  FailInput,
  FinishInput,
  RunConnection,
  RunItem,
  RunPort,
} from '../connector.js';
import { HubRefusedError } from '../errors.js';
import { RunContext, runConnector } from '../run.js';

// The hub in memory (connectors-v3.md, sections 3, 4, 5, 7 and 8; plan steps
// 5, 6 and 8), for a connector's specs: what a run writes, Have leases, sets,
// the run queue with its leases, and the one access rule. It keeps the rules
// the hub keeps, nothing of any source. Its own spec runs the case table the
// hub's run writer runs (cases.ts).

export type Trust = 'trusted' | 'personal';
export type Owner = { user: string } | { group: string };
export type RunStatus =
  'queued' | 'leased' | 'succeeded' | 'partial' | 'failed' | 'cancelled';

export interface FakeHubOptions {
  // ms since the epoch; the hub's own clock (advance()) by default
  now?: () => number;
  // how long a Have's "downloading" holds
  contentLeaseMs?: number;
  // how long a run's lease holds; every call of the run renews it
  runLeaseMs?: number;
  // runs given out this many times are failed
  maxAttempts?: number;
  maxContentBytes?: number;
  maxStateBytes?: number;
  // a personal connector's quotas, per connection
  personalMaxItems?: number;
  personalMaxBytes?: number;
}

interface ConnectorRec {
  name: string;
  trust: Trust;
  topType: string;
}

interface ItemRec {
  id: number;
  space: string;
  key: string;
}

interface RefRec {
  space: string;
  contentId: string;
  hash?: string;
  size?: number;
  leaseUntil?: number;
  leaseRun?: string;
}

interface LinkRec {
  item: ItemRec;
  parent?: ItemRec;
  root?: ItemRec;
  data: Omit<RunItem, 'key' | 'parent' | 'contentId'>;
  ref?: RefRec;
  confirmedRun?: string;
  confirmedAt: number;
}

interface SetRec {
  space: string;
  setId: string;
  links: Map<number, LinkRec>;
}

interface ConnectionRec {
  id: string;
  connector: ConnectorRec;
  kind: string;
  owner: Owner;
  settings: Record<string, Json>;
  secrets: Record<string, string>;
  state: Json | null;
  status: 'active' | 'rejected';
  expiresAt?: number;
  space: string;
  links: Map<number, LinkRec>;
  // by the scope's item id, 0 for the whole connection
  sets: Map<number, SetRec>;
  notBefore: number;
  epoch: number;
}

export interface RunRecord {
  id: string;
  connectionId: string;
  status: RunStatus;
  attempt: number;
  notBefore: number;
  partial: boolean;
  fails: FailInput[];
  // what the run sent, in order
  items: RunItem[];
  blobs: { contentId: string; sha256: string; size: number }[];
  setsUsed: { scope: string; setId: string }[];
  completes: string[];
}

interface RunRec extends RunRecord {
  token?: string;
  leaseUntil?: number;
  sets: { scope: string; setId: string }[];
}

// what a person sees of one thing, through the link the rule picked
export interface VisibleThing {
  space: string;
  key: string;
  type: string;
  title?: string;
  parent?: string;
  contentId?: string;
  // the sha256 of its bytes, when the hub has them
  hash?: string;
  // the connection the link is of, or of the set's connection
  connectionId: string;
  via: 'connection' | 'set' | 'grant' | 'admin';
}

export interface RunGrantLike {
  runId: string;
  token: string;
  connection: RunConnection;
}

const MINUTE = 60_000;

const refused = (reason: HubReason, message: string) =>
  new HubRefusedError(reason, message);

async function bytesOf(data: BlobData) {
  if (data instanceof Uint8Array) return Buffer.from(data);
  const chunks: Buffer[] = [];
  for await (const chunk of data) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export class FakeHub {
  private clock = Date.parse('2026-01-01T00:00:00Z');
  private readonly options: Required<Omit<FakeHubOptions, 'now'>> & {
    now: () => number;
  };
  private readonly connectors = new Map<string, ConnectorRec>();
  private readonly connections = new Map<string, ConnectionRec>();
  private readonly items = new Map<string, ItemRec>();
  private readonly refs = new Map<string, RefRec>();
  private readonly sets = new Map<string, SetRec>();
  private readonly blobs = new Map<string, Buffer>();
  private readonly runs = new Map<string, RunRec>();
  private readonly users = new Map<
    string,
    { admin: boolean; banned: boolean }
  >();
  private readonly groups = new Map<string, Set<string>>();
  private readonly grants = new Map<string, Set<number>>();
  private nextItem = 1;
  private nextConnection = 1;

  constructor(options: FakeHubOptions = {}) {
    this.options = {
      now: options.now ?? (() => this.clock),
      contentLeaseMs: options.contentLeaseMs ?? 10 * MINUTE,
      runLeaseMs: options.runLeaseMs ?? 10 * MINUTE,
      maxAttempts: options.maxAttempts ?? 3,
      maxContentBytes: options.maxContentBytes ?? 512 * 1024 * 1024,
      maxStateBytes: options.maxStateBytes ?? 64 * 1024,
      personalMaxItems: options.personalMaxItems ?? 100_000,
      personalMaxBytes: options.personalMaxBytes ?? 1024 * 1024 * 1024,
    };
  }

  get now() {
    return this.options.now();
  }

  // moves the hub's own clock
  advance(ms: number) {
    this.clock += ms;
  }

  // People and groups. The group `all` holds everyone, with no rows
  user(id: string, flags: { admin?: boolean; banned?: boolean } = {}) {
    this.users.set(id, { admin: !!flags.admin, banned: !!flags.banned });
    return this;
  }

  group(id: string, members: string[] = []) {
    const group = this.groups.get(id) ?? new Set();
    members.forEach((m) => group.add(m));
    this.groups.set(id, group);
    return this;
  }

  leave(group: string, user: string) {
    this.groups.get(group)?.delete(user);
    return this;
  }

  // a grant of a top thing to a person, through group connections only
  grant(user: string, space: string, key: string) {
    const item = this.item(space, key);
    const granted = this.grants.get(user) ?? new Set();
    granted.add(item.id);
    this.grants.set(user, granted);
    return this;
  }

  connector(name: string, options: { trust?: Trust; topType?: string } = {}) {
    this.connectors.set(name, {
      name,
      trust: options.trust ?? 'trusted',
      topType: options.topType ?? 'course',
    });
    return this;
  }

  // A connection, owned by a person or a group; the connector is made
  // trusted if the hub doesn't know it yet
  connect(options: {
    connector: string;
    owner: Owner;
    kind?: string;
    settings?: Record<string, Json>;
    secrets?: Record<string, string>;
    state?: Json | null;
  }): string {
    if (!this.connectors.has(options.connector))
      this.connector(options.connector);
    const connector = this.connectors.get(options.connector)!;
    if (connector.trust === 'personal' && !('user' in options.owner))
      throw new Error('a personal connector is owned by a person only');
    const id = `c${this.nextConnection++}`;
    this.connections.set(id, {
      id,
      connector,
      kind: options.kind ?? 'default',
      owner: options.owner,
      settings: options.settings ?? {},
      secrets: options.secrets ?? {},
      state: options.state ?? null,
      status: 'active',
      space: connector.trust === 'trusted' ? connector.name : `p:${id}`,
      links: new Map(),
      sets: new Map(),
      notBefore: 0,
      epoch: 0,
    });
    return id;
  }

  // The connection is gone: all its links with it
  disconnect(connectionId: string) {
    this.connections.delete(connectionId);
    this.collectSets();
  }

  connection(connectionId: string) {
    const c = this.conn(connectionId);
    return {
      id: c.id,
      space: c.space,
      status: c.status,
      state: c.state,
      expiresAt: c.expiresAt === undefined ? undefined : new Date(c.expiresAt),
      notBefore: c.notBefore,
      epoch: c.epoch,
    };
  }

  // the links the connection holds itself, and those of its sets
  links(connectionId: string) {
    const c = this.conn(connectionId);
    const own = [...c.links.values()].map((l) =>
      this.describe(l, c, 'connection'),
    );
    const ofSets = [...c.sets.values()].flatMap((s) =>
      [...s.links.values()].map((l) => this.describe(l, c, 'set')),
    );
    return [...own, ...ofSets];
  }

  // Run queue (section 8): one queued or leased run per connection
  enqueue(connectionId: string): string {
    this.reap();
    const c = this.conn(connectionId);
    const going = this.activeRun(connectionId);
    if (going) return going.id;
    const run: RunRec = {
      id: randomUUID(),
      connectionId,
      status: 'queued',
      attempt: 0,
      notBefore: Math.max(c.notBefore, this.now),
      partial: false,
      fails: [],
      items: [],
      blobs: [],
      setsUsed: [],
      completes: [],
      sets: [],
    };
    this.runs.set(run.id, run);
    return run.id;
  }

  // the next queued run of the connector that is due, leased; null if none
  nextRun(connector: string): RunGrantLike | null {
    this.reap();
    const due = [...this.runs.values()].find(
      (r) =>
        r.status === 'queued' &&
        r.notBefore <= this.now &&
        this.connections.get(r.connectionId)?.connector.name === connector,
    );
    return due ? this.lease(due) : null;
  }

  // a run the connector decides on, in the same queue
  openRun(connectionId: string): RunGrantLike {
    this.reap();
    const going = this.activeRun(connectionId);
    if (going?.status === 'leased')
      throw new Error(`a run of ${connectionId} is going`);
    return this.lease(this.runs.get(this.enqueue(connectionId))!);
  }

  // the calls of a run, by its token
  port(token: string): RunPort {
    return new FakeRunPort(this, token);
  }

  run(runId: string): RunRecord {
    const {
      token: _t,
      leaseUntil: _l,
      sets: _s,
      ...run
    } = this.runs.get(runId)!;
    return run;
  }

  history(connectionId: string): RunRecord[] {
    return [...this.runs.values()]
      .filter((r) => r.connectionId === connectionId)
      .map((r) => this.run(r.id));
  }

  // One run of the connection by the connector, as the hub's executor runs
  // a built-in one: queued, leased, synced, finished
  async sync(
    connector: ConnectsSource,
    connectionId: string,
    options: { signal?: AbortSignal; batch?: number } = {},
  ): Promise<RunRecord> {
    const grant = this.openRun(connectionId);
    const run = new RunContext(
      grant.connection,
      this.port(grant.token),
      options.signal ?? new AbortController().signal,
      { batch: options.batch },
    );
    await runConnector(connector, run);
    return this.run(grant.runId);
  }

  // The access rule (section 3): what a person sees, one link per thing
  view(user: string): VisibleThing[] {
    const seen = new Map<number, VisibleThing>();
    for (const thing of this.visible(user)) {
      if (!seen.has(thing.itemId)) seen.set(thing.itemId, thing.thing);
    }
    return [...seen.values()].sort((a, b) =>
      `${a.space}\0${a.key}`.localeCompare(`${b.space}\0${b.key}`),
    );
  }

  sees(user: string, key: string) {
    return this.view(user).some((t) => t.key === key);
  }

  // the sha256 of every content the person may read
  hashes(user: string): Set<string> {
    return new Set(
      this.visible(user).flatMap((v) => (v.thing.hash ? [v.thing.hash] : [])),
    );
  }

  // the bytes of a thing, through a link the person sees that names them
  bytes(user: string, key: string): Buffer | null {
    const hash = this.visible(user).find(
      (v) => v.thing.key === key && v.thing.hash,
    )?.thing.hash;
    return hash ? this.blobs.get(hash)! : null;
  }

  // ----- the run writer, called by FakeRunPort -----

  /** @internal */
  claim(token: string): { run: RunRec; c: ConnectionRec } {
    this.reap();
    const run = [...this.runs.values()].find((r) => r.token === token);
    if (!run || run.status !== 'leased')
      throw refused('RUN_LOST', 'the run is over or its lease is gone');
    const c = this.connections.get(run.connectionId);
    if (!c) throw refused('RUN_LOST', 'the connection is gone');
    run.leaseUntil = this.now + this.options.runLeaseMs;
    return { run, c };
  }

  /** @internal */
  upsert(token: string, items: RunItem[]) {
    const { run, c } = this.claim(token);
    // all of the batch or none, as the hub's transaction
    const known = new Set([...c.links.values()].map((l) => l.item.key));
    let added = 0;
    for (const item of items) {
      if (typeof item.key !== 'string' || !item.key)
        throw refused('INVALID_ITEM', 'a thing has a key');
      if (typeof item.type !== 'string' || !item.type)
        throw refused('INVALID_ITEM', `${item.key} has no type`);
      if (item.contentId !== undefined && !item.contentId)
        throw refused('INVALID_ITEM', `${item.key} has an empty content id`);
      if (item.parent !== undefined && !known.has(item.parent))
        throw refused('UNKNOWN_PARENT', `${item.key}: ${item.parent}`);
      if (!known.has(item.key)) added++;
      known.add(item.key);
    }
    if (
      c.connector.trust === 'personal' &&
      c.links.size + added > this.options.personalMaxItems
    )
      throw refused('QUOTA', 'too many things');
    for (const item of items) {
      const target = this.item(c.space, item.key);
      const { key: _k, parent, contentId, ...data } = item;
      const parentItem = parent ? this.item(c.space, parent) : undefined;
      const parentLink = parentItem && c.links.get(parentItem.id);
      const link: LinkRec = {
        item: target,
        parent: parentItem,
        root: item.type === c.connector.topType ? target : parentLink?.root,
        data,
        ref: contentId ? this.ref(c.space, contentId) : undefined,
        confirmedRun: run.id,
        confirmedAt: this.now,
      };
      c.links.set(target.id, link);
      run.items.push(item);
    }
  }

  /** @internal */
  remove(token: string, keys: string[]) {
    const { c } = this.claim(token);
    for (const key of keys) {
      const item = this.items.get(`${c.space}\0${key}`);
      if (!item) continue;
      for (const id of this.subtree(c.links, item.id, true)) c.links.delete(id);
    }
  }

  /** @internal */
  complete(token: string, scope: string) {
    const { run } = this.claim(token);
    run.completes.push(scope);
  }

  /** @internal */
  have(token: string, contentIds: string[]): Map<string, ContentState> {
    const { run, c } = this.claim(token);
    const answers = new Map<string, ContentState>();
    for (const id of contentIds) {
      // a personal connector learns nothing of what the hub has
      if (c.connector.trust === 'personal') {
        answers.set(id, 'missing');
        continue;
      }
      const ref = this.ref(c.space, id);
      if (ref.hash) answers.set(id, 'have');
      else if (
        ref.leaseUntil !== undefined &&
        ref.leaseUntil > this.now &&
        ref.leaseRun !== run.id
      )
        answers.set(id, 'downloading');
      else {
        ref.leaseUntil = this.now + this.options.contentLeaseMs;
        ref.leaseRun = run.id;
        answers.set(id, 'missing');
      }
    }
    return answers;
  }

  /** @internal */
  putBlob(token: string, contentId: string, bytes: Buffer) {
    const { run, c } = this.claim(token);
    if (bytes.length > this.options.maxContentBytes)
      throw refused('CONTENT_TOO_LARGE', contentId);
    if (c.connector.trust === 'personal') {
      const used = [...this.refs.values()]
        .filter((r) => r.space === c.space)
        .reduce((sum, r) => sum + (r.size ?? 0), 0);
      if (used + bytes.length > this.options.personalMaxBytes)
        throw refused('QUOTA', 'too many bytes');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    this.blobs.set(sha256, bytes);
    const ref = this.ref(c.space, contentId);
    ref.hash = sha256;
    ref.size = bytes.length;
    ref.leaseUntil = undefined;
    ref.leaseRun = undefined;
    run.blobs.push({ contentId, sha256, size: bytes.length });
    return sha256;
  }

  /** @internal */
  haveSet(token: string, setId: string) {
    const { c } = this.claim(token);
    if (c.connector.trust === 'personal') return false;
    return this.sets.has(`${c.space}\0${setId}`);
  }

  /** @internal */
  useSet(token: string, scope: string, setId: string) {
    const { run, c } = this.claim(token);
    const scopeId = this.scopeId(c, scope);
    run.setsUsed.push({ scope, setId });
    const set = this.sets.get(`${c.space}\0${setId}`);
    if (!set) {
      // registered at Finish, once the run is whole
      run.sets.push({ scope, setId });
      return;
    }
    c.sets.set(scopeId, set);
    for (const id of this.under(c.links, scopeId)) c.links.delete(id);
    this.collectSets();
  }

  /** @internal */
  fail(token: string, input: FailInput) {
    const { run, c } = this.claim(token);
    run.fails.push(input);
    if (input.kind === 'auth') c.status = 'rejected';
    else if (input.kind === 'rate_limited' || input.kind === 'down') {
      if (input.retryAfter !== undefined)
        c.notBefore = this.now + input.retryAfter * 1000;
    } else if (c.connector.trust === 'trusted') {
      // not_found, forbidden: what is under the scope closes now
      const scopeId = this.scopeIdOrNull(c, input.scope);
      if (scopeId === null) return;
      const ids =
        scopeId === 0
          ? [...c.links.keys()]
          : this.subtree(c.links, scopeId, true);
      ids.forEach((id) => c.links.delete(id));
      for (const key of c.sets.keys())
        if (key === scopeId || scopeId === 0 || ids.includes(key))
          c.sets.delete(key);
      this.collectSets();
    }
  }

  /** @internal */
  finish(token: string, input: FinishInput) {
    const { run, c } = this.claim(token);
    const state = JSON.stringify(input.state);
    if (Buffer.byteLength(state) > this.options.maxStateBytes)
      throw refused('STATE_TOO_LARGE', `${Buffer.byteLength(state)} bytes`);
    if (input.expected !== undefined && input.expected !== stableHash(c.state))
      throw refused('RUN_LOST', 'the state moved on since the run began');
    run.partial = input.partial;
    if (!input.partial) {
      for (const scope of run.completes) {
        const scopeId = this.scopeIdOrNull(c, scope);
        if (scopeId === null) continue;
        const stale = [...c.links.values()].filter(
          (l) => (l.parent?.id ?? 0) === scopeId && l.confirmedRun !== run.id,
        );
        for (const link of stale)
          for (const id of this.subtree(c.links, link.item.id, true))
            c.links.delete(id);
      }
      for (const { scope, setId } of run.sets) {
        const scopeId = this.scopeIdOrNull(c, scope);
        if (scopeId === null) continue;
        const key = `${c.space}\0${setId}`;
        let set = this.sets.get(key);
        if (!set) {
          set = { space: c.space, setId, links: new Map() };
          for (const id of this.under(c.links, scopeId))
            set.links.set(id, c.links.get(id)!);
          this.sets.set(key, set);
        }
        for (const id of this.under(c.links, scopeId)) c.links.delete(id);
        c.sets.set(scopeId, set);
      }
    }
    this.collectSets();
    if (input.facts?.tokenExpiresAt)
      c.expiresAt = input.facts.tokenExpiresAt.getTime();
    c.state = input.state;
    c.epoch++;
    run.status = input.partial
      ? 'partial'
      : run.fails.some((f) => f.scope === '')
        ? 'failed'
        : 'succeeded';
    run.token = undefined;
    run.leaseUntil = undefined;
  }

  // ----- inside -----

  private conn(id: string) {
    const c = this.connections.get(id);
    if (!c) throw new Error(`no connection ${id}`);
    return c;
  }

  private item(space: string, key: string): ItemRec {
    const at = `${space}\0${key}`;
    let item = this.items.get(at);
    if (!item) {
      item = { id: this.nextItem++, space, key };
      this.items.set(at, item);
    }
    return item;
  }

  private ref(space: string, contentId: string): RefRec {
    const at = `${space}\0${contentId}`;
    let ref = this.refs.get(at);
    if (!ref) {
      ref = { space, contentId };
      this.refs.set(at, ref);
    }
    return ref;
  }

  // the item id of a scope, 0 for the whole connection; a scope the
  // connection never sent is an UNKNOWN_PARENT
  private scopeId(c: ConnectionRec, scope: string) {
    const id = this.scopeIdOrNull(c, scope);
    if (id === null) throw refused('UNKNOWN_PARENT', `scope ${scope}`);
    return id;
  }

  private scopeIdOrNull(c: ConnectionRec, scope: string): number | null {
    if (!scope) return 0;
    const item = this.items.get(`${c.space}\0${scope}`);
    return item && c.links.has(item.id) ? item.id : null;
  }

  // the ids of the links under an item (0: all), the item itself not
  private under(links: Map<number, LinkRec>, scopeId: number) {
    if (scopeId === 0) return [...links.keys()];
    return this.subtree(links, scopeId, false);
  }

  private subtree(links: Map<number, LinkRec>, id: number, withSelf: boolean) {
    const found: number[] = withSelf && links.has(id) ? [id] : [];
    const queue = [id];
    while (queue.length) {
      const at = queue.shift()!;
      for (const link of links.values())
        if (link.parent?.id === at && !found.includes(link.item.id)) {
          found.push(link.item.id);
          queue.push(link.item.id);
        }
    }
    return found;
  }

  // sets no connection uses are dropped
  private collectSets() {
    const used = new Set<SetRec>();
    for (const c of this.connections.values())
      for (const set of c.sets.values()) used.add(set);
    for (const [key, set] of this.sets)
      if (!used.has(set)) this.sets.delete(key);
  }

  private activeRun(connectionId: string) {
    return [...this.runs.values()].find(
      (r) =>
        r.connectionId === connectionId &&
        (r.status === 'queued' || r.status === 'leased'),
    );
  }

  private lease(run: RunRec): RunGrantLike {
    const c = this.conn(run.connectionId);
    run.status = 'leased';
    run.attempt++;
    run.token = `rt_${randomUUID()}`;
    run.leaseUntil = this.now + this.options.runLeaseMs;
    return {
      runId: run.id,
      token: run.token,
      connection: {
        id: c.id,
        kind: c.kind,
        settings: structuredClone(c.settings),
        secrets: structuredClone(c.secrets),
        state: structuredClone(c.state),
      },
    };
  }

  // leases gone: back to the queue, or failed after the last attempt
  private reap() {
    for (const run of this.runs.values()) {
      if (run.status !== 'leased' || run.leaseUntil! > this.now) continue;
      run.token = undefined;
      run.leaseUntil = undefined;
      run.status =
        run.attempt >= this.options.maxAttempts ? 'failed' : 'queued';
    }
  }

  private visible(user: string) {
    const flags = this.users.get(user) ?? { admin: false, banned: false };
    const out: { itemId: number; thing: VisibleThing }[] = [];
    if (flags.banned) return out;
    const groups = new Set(
      [...this.groups].filter(([, m]) => m.has(user)).map(([g]) => g),
    );
    groups.add('all');
    const live = [...this.connections.values()].filter(
      (c) =>
        c.status === 'active' &&
        (c.expiresAt === undefined || c.expiresAt > this.now),
    );
    const mine = (c: ConnectionRec) =>
      'user' in c.owner ? c.owner.user === user : groups.has(c.owner.group);
    const push = (l: LinkRec, c: ConnectionRec, via: VisibleThing['via']) =>
      out.push({ itemId: l.item.id, thing: this.describe(l, c, via) });
    const all = (c: ConnectionRec) => [
      ...[...c.links.values()].map((l) => [l, 'connection'] as const),
      ...[...c.sets.values()].flatMap((s) =>
        [...s.links.values()].map((l) => [l, 'set'] as const),
      ),
    ];
    // own before group, as the read side picks
    const ordered = [
      ...live.filter((c) => 'user' in c.owner && mine(c)),
      ...live.filter((c) => 'group' in c.owner && mine(c)),
    ];
    for (const c of ordered) for (const [l, via] of all(c)) push(l, c, via);
    const granted = this.grants.get(user);
    if (granted)
      for (const c of live.filter((c) => 'group' in c.owner))
        for (const [l] of all(c))
          if (l.root && granted.has(l.root.id)) push(l, c, 'grant');
    if (flags.admin)
      for (const c of this.connections.values())
        for (const [l] of all(c)) push(l, c, 'admin');
    return out;
  }

  private describe(
    l: LinkRec,
    c: ConnectionRec,
    via: VisibleThing['via'],
  ): VisibleThing {
    return {
      space: l.item.space,
      key: l.item.key,
      type: l.data.type,
      title: l.data.title,
      parent: l.parent?.key,
      contentId: l.ref?.contentId,
      hash: l.ref?.hash,
      connectionId: c.id,
      via,
    };
  }
}

// A run's calls on the fake hub, by its token: each renews the run's lease,
// and a run whose lease is gone is refused with RUN_LOST
class FakeRunPort implements RunPort {
  constructor(
    private readonly hub: FakeHub,
    private readonly token: string,
  ) {}

  async upsert(items: RunItem[]) {
    this.hub.upsert(this.token, structuredClone(items));
  }

  async remove(keys: string[]) {
    this.hub.remove(this.token, keys);
  }

  async complete(scope: string) {
    this.hub.complete(this.token, scope);
  }

  async have(contentIds: string[]) {
    return this.hub.have(this.token, contentIds);
  }

  async putBlob(contentId: string, data: BlobData) {
    this.hub.claim(this.token);
    return this.hub.putBlob(this.token, contentId, await bytesOf(data));
  }

  async haveSet(setId: string) {
    return this.hub.haveSet(this.token, setId);
  }

  async useSet(scope: string, setId: string) {
    this.hub.useSet(this.token, scope, setId);
  }

  async fail(input: FailInput) {
    this.hub.fail(this.token, input);
  }

  async finish(input: FinishInput) {
    this.hub.finish(this.token, structuredClone(input));
  }
}
