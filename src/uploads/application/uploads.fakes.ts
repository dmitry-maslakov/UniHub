import type { Readable } from 'node:stream';
import { FOLDER, type Entry, type Node } from '../domain/tree.js';
import {
  UploadCourses,
  UploadRuns,
  UploadSpaces,
  UploadTree,
  type OwnSpace,
  type Usage,
  type Writes,
} from './ports.js';

// In-memory stand-ins for uploads' ports, as the use cases' specs need
// them: one tree per connection, rooted as the catalog roots its links

export class FakeSpaces extends UploadSpaces {
  readonly byUser = new Map<string, OwnSpace>();

  async of(userId: string) {
    return this.byUser.get(userId) ?? null;
  }

  async ensure(userId: string) {
    const found = this.byUser.get(userId);
    if (found) return found;
    const made = { id: `${userId}-up`, space: `p:${userId}-up` };
    this.byUser.set(userId, made);
    return made;
  }
}

interface Row extends Entry {
  itemId: string;
}

// the connections' links, by their keys; the item ids are `i:` and the key
export class FakeTree extends UploadTree {
  readonly rows = new Map<string, Map<string, Row>>();
  usageOf: Usage = { bytes: 0, items: 0, maxBytes: 1000, maxItems: 100 };

  of(connectionId: string) {
    let rows = this.rows.get(connectionId);
    if (!rows) this.rows.set(connectionId, (rows = new Map()));
    return rows;
  }

  // as the run writer writes it: each link rooted at the top folder it is
  // or is under, from its parent as it stands
  write(connectionId: string, entries: readonly Entry[]) {
    const rows = this.of(connectionId);
    for (const entry of entries) {
      if (entry.parent !== undefined && !rows.has(entry.parent))
        throw new Error(`unknown parent ${entry.parent}`);
      rows.set(entry.key, { ...entry, itemId: `i:${entry.key}` });
    }
  }

  drop(connectionId: string, keys: readonly string[]) {
    const rows = this.of(connectionId);
    const gone = new Set(keys);
    let more = true;
    while (more) {
      more = false;
      for (const row of rows.values())
        if (row.parent && gone.has(row.parent) && !gone.has(row.key)) {
          gone.add(row.key);
          more = true;
        }
    }
    for (const key of gone) rows.delete(key);
  }

  async item(connectionId: string, by: { itemId: string } | { key: string }) {
    const rows = this.of(connectionId);
    const key = 'key' in by ? by.key : by.itemId.replace(/^i:/, '');
    const row = rows.get(key);
    return row ? this.node(rows, row) : null;
  }

  async subtree(connectionId: string, itemId: string) {
    const rows = this.of(connectionId);
    const top = rows.get(itemId.replace(/^i:/, ''));
    if (!top) return [];
    const out = [top];
    for (let i = 0; i < out.length; i++)
      for (const row of rows.values())
        if (row.parent === out[i].key) out.push(row);
    return out.map((row) => ({ ...this.node(rows, row), ancestorIds: [] }));
  }

  async usage() {
    return this.usageOf;
  }

  private node(rows: Map<string, Row>, row: Row): Node {
    const ancestors: Row[] = [];
    for (let at = row.parent; at !== undefined; at = rows.get(at)!.parent)
      ancestors.push(rows.get(at)!);
    const root = [row, ...ancestors].find((r) => r.type === FOLDER);
    return {
      itemId: row.itemId,
      key: row.key,
      parentId: row.parent === undefined ? null : `i:${row.parent}`,
      parentKey: row.parent ?? null,
      rootId: root?.itemId ?? null,
      type: row.type,
      title: row.title,
      mime: row.mime ?? null,
      size: row.size ?? null,
      sourceUpdatedAt: row.updatedAt ?? null,
      contentId: row.contentId ?? null,
      ancestorIds: ancestors.map((a) => a.itemId),
    };
  }
}

// each run's writes, in order, into the tree, one run of a connection at
// a time as UserRuns has them; a putBlob refused when told
export class FakeRuns extends UploadRuns {
  readonly runs: { connectionId: string; writes: unknown[][] }[] = [];
  refuseBlob?: Error;
  private going = new Map<string, Promise<unknown>>();

  constructor(private readonly tree: FakeTree) {
    super();
  }

  run<T>(connectionId: string, write: (w: Writes) => Promise<T>) {
    const before = this.going.get(connectionId) ?? Promise.resolve();
    const next = before.then(
      () => this.once(connectionId, write),
      () => this.once(connectionId, write),
    );
    this.going.set(
      connectionId,
      next.catch(() => undefined),
    );
    return next;
  }

  private async once<T>(
    connectionId: string,
    write: (w: Writes) => Promise<T>,
  ) {
    const run = { connectionId, writes: [] as unknown[][] };
    this.runs.push(run);
    return write({
      upsert: async (entries) => {
        run.writes.push(['upsert', entries]);
        this.tree.write(connectionId, entries);
      },
      remove: async (keys) => {
        run.writes.push(['remove', keys]);
        this.tree.drop(connectionId, keys);
      },
      putBlob: async (contentId, bytes: Readable, sha) => {
        bytes.resume();
        run.writes.push(['putBlob', contentId, sha]);
        if (this.refuseBlob) throw this.refuseBlob;
      },
    });
  }
}

export class FakeCourses extends UploadCourses {
  readonly shown = new Map<string, { course: string; year: number | null }>();

  async show(_: string, itemId: string, course: string, year: number | null) {
    this.shown.set(itemId, { course, year });
  }

  async stop(_: string, itemId: string) {
    return this.shown.delete(itemId);
  }
}
