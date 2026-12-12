import { createHash } from 'node:crypto';
import { stableHash, type HubReason } from '@app/connector-kit';
import type { Json } from '@app/kernel';
import type {
  BlobData,
  ConnectsSource,
  ContentState,
  FailInput,
  FinishInput,
  RunItem,
  RunPort,
} from '../connector.js';
import { HubRefusedError } from '../errors.js';
import { RunContext, runConnector } from '../run.js';

// For a connector's specs: a RunPort per connection that records what each
// run sends and keeps what a connection holds after it, so a spec can look
// at a connector's output across runs. It keeps no rule of the hub's beyond
// what a connector depends on (a parent sent first, Complete closing what a
// whole run didn't confirm, sets, the bytes it has); the hub's own rules are
// tested on the hub (run-writer.e2e-spec.ts).

export interface RunRecord {
  status: 'succeeded' | 'partial' | 'failed';
  fails: FailInput[];
  // what the run sent, in order
  items: RunItem[];
  blobs: { contentId: string; sha256: string; size: number }[];
  setsUsed: { scope: string; setId: string }[];
  completes: string[];
}

// a thing a connection holds, its own or through a set
export interface HeldThing {
  key: string;
  type: string;
  title?: string;
  parent?: string;
  contentId?: string;
  // the sha256 of its bytes, when the hub has them
  hash?: string;
}

interface Link {
  item: RunItem;
  run: number;
}

interface Connection {
  kind: string;
  settings: Record<string, Json>;
  secrets: Record<string, string>;
  state: Json | null;
  status: 'active' | 'rejected';
  expiresAt?: Date;
  // finished runs
  epoch: number;
  links: Map<string, Link>;
  // by scope, '' for the whole connection
  sets: Map<string, string>;
  runs: RunRecord[];
}

const refused = (reason: HubReason, message: string) =>
  new HubRefusedError(reason, message);

async function bytesOf(data: BlobData) {
  if (data instanceof Uint8Array) return Buffer.from(data);
  const chunks: Buffer[] = [];
  for await (const chunk of data) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export class RecordingHub {
  private readonly connections = new Map<string, Connection>();
  // content id to sha256, and sha256 to bytes: shared, as the hub's are
  private readonly hashes = new Map<string, string>();
  private readonly blobs = new Map<string, Buffer>();
  // set id to the links it was made of
  private readonly sets = new Map<string, Map<string, Link>>();
  private runs = 0;

  constructor(private readonly options: { maxContentBytes?: number } = {}) {}

  connect(
    options: {
      kind?: string;
      settings?: Record<string, Json>;
      secrets?: Record<string, string>;
      state?: Json | null;
    } = {},
  ): string {
    const id = `c${this.connections.size + 1}`;
    this.connections.set(id, {
      kind: options.kind ?? 'default',
      settings: options.settings ?? {},
      secrets: options.secrets ?? {},
      state: options.state ?? null,
      status: 'active',
      epoch: 0,
      links: new Map(),
      sets: new Map(),
      runs: [],
    });
    return id;
  }

  connection(id: string) {
    const { status, state, expiresAt, epoch } = this.conn(id);
    return { status, state, expiresAt, epoch };
  }

  // what the connection holds, by key
  links(id: string): HeldThing[] {
    const c = this.conn(id);
    const all = [
      ...c.links.values(),
      ...[...c.sets.values()].flatMap((set) => [
        ...(this.sets.get(set)?.values() ?? []),
      ]),
    ];
    return all
      .map(({ item }) => ({
        key: item.key,
        type: item.type,
        ...(item.title !== undefined && { title: item.title }),
        ...(item.parent && { parent: item.parent }),
        ...(item.contentId && {
          contentId: item.contentId,
          hash: this.hashes.get(item.contentId),
        }),
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  bytes(id: string, key: string): Buffer | null {
    const hash = this.links(id).find((t) => t.key === key)?.hash;
    return hash ? this.blobs.get(hash)! : null;
  }

  history(id: string): RunRecord[] {
    return this.conn(id).runs;
  }

  // one run of the connection by the connector, as the hub's executor runs
  // a built-in one
  async sync(
    connector: ConnectsSource,
    id: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<RunRecord> {
    const c = this.conn(id);
    const run = new RunContext(
      {
        id,
        kind: c.kind,
        settings: structuredClone(c.settings),
        secrets: structuredClone(c.secrets),
        state: structuredClone(c.state),
      },
      this.port(id),
      options.signal ?? new AbortController().signal,
    );
    await runConnector(connector, run);
    return c.runs.at(-1)!;
  }

  // a run's calls; a spec may wrap them
  port(id: string): RunPort {
    const c = this.conn(id);
    const runId = ++this.runs;
    const record: RunRecord = {
      status: 'succeeded',
      fails: [],
      items: [],
      blobs: [],
      setsUsed: [],
      completes: [],
    };
    c.runs.push(record);
    const newSets = new Map<string, string>();
    const under = (scope: string, links = c.links) =>
      [...links.values()].filter((l) => this.isUnder(l.item, scope, links));
    const drop = (keys: string[]) =>
      keys.forEach((key) => {
        for (const l of under(key)) c.links.delete(l.item.key);
        c.links.delete(key);
      });

    return {
      upsert: async (items) => {
        const known = new Set(c.links.keys());
        for (const item of items) {
          if (!item.key || !item.type)
            throw refused('INVALID_ITEM', `${item.key} has no key or type`);
          if (item.parent !== undefined && !known.has(item.parent))
            throw refused('UNKNOWN_PARENT', `${item.key}: ${item.parent}`);
          known.add(item.key);
        }
        for (const item of structuredClone(items)) {
          c.links.set(item.key, { item, run: runId });
          record.items.push(item);
        }
      },
      remove: async (keys) => drop(keys),
      complete: async (scope) => {
        record.completes.push(scope);
      },
      have: async (contentIds) =>
        new Map<string, ContentState>(
          contentIds.map((id) => [
            id,
            this.hashes.has(id) ? 'have' : 'missing',
          ]),
        ),
      putBlob: async (contentId, data) => {
        const bytes = await bytesOf(data);
        if (bytes.length > (this.options.maxContentBytes ?? Infinity))
          throw refused('CONTENT_TOO_LARGE', contentId);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        this.blobs.set(sha256, bytes);
        this.hashes.set(contentId, sha256);
        record.blobs.push({ contentId, sha256, size: bytes.length });
        return sha256;
      },
      haveSet: async (setId) => this.sets.has(setId),
      useSet: async (scope, setId) => {
        if (scope && !c.links.has(scope))
          throw refused('UNKNOWN_PARENT', `scope ${scope}`);
        record.setsUsed.push({ scope, setId });
        if (!this.sets.has(setId)) return void newSets.set(scope, setId);
        c.sets.set(scope, setId);
        for (const l of under(scope)) c.links.delete(l.item.key);
      },
      fail: async (input) => {
        record.fails.push(input);
        if (input.kind === 'auth') c.status = 'rejected';
        else if (input.kind === 'not_found' || input.kind === 'forbidden') {
          if (!input.scope) {
            c.links.clear();
            c.sets.clear();
          } else if (c.links.has(input.scope)) {
            drop([input.scope]);
            c.sets.delete(input.scope);
          }
        }
      },
      finish: async (input: FinishInput) => {
        if (
          input.expected !== undefined &&
          input.expected !== stableHash(c.state)
        )
          throw refused('RUN_LOST', 'the state moved on since the run began');
        if (!input.partial) {
          for (const scope of record.completes) {
            if (scope && !c.links.has(scope)) continue;
            const stale = [...c.links.values()].filter(
              (l) => (l.item.parent ?? '') === scope && l.run !== runId,
            );
            drop(stale.map((l) => l.item.key));
          }
          for (const [scope, setId] of newSets) {
            if (scope && !c.links.has(scope)) continue;
            const links = under(scope);
            if (!this.sets.has(setId))
              this.sets.set(setId, new Map(links.map((l) => [l.item.key, l])));
            for (const l of links) c.links.delete(l.item.key);
            c.sets.set(scope, setId);
          }
        }
        if (input.facts?.tokenExpiresAt)
          c.expiresAt = input.facts.tokenExpiresAt;
        c.state = structuredClone(input.state);
        c.epoch++;
        record.status = input.partial
          ? 'partial'
          : record.fails.some((f) => f.scope === '')
            ? 'failed'
            : 'succeeded';
      },
    };
  }

  private conn(id: string) {
    const c = this.connections.get(id);
    if (!c) throw new Error(`no connection ${id}`);
    return c;
  }

  // whether a thing is under a scope ('' is everything), itself not
  private isUnder(item: RunItem, scope: string, links: Map<string, Link>) {
    if (!scope) return true;
    for (let at = item.parent; at; at = links.get(at)?.item.parent)
      if (at === scope) return true;
    return false;
  }
}
