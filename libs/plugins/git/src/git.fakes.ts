import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import {
  ContentHash,
  type CoursePass,
  type CourseRecord,
  type FileRecord,
  type ItemRecord,
  type Json,
  type PortalIngest,
} from '@app/plugin-sdk';
import { addressOf, type Repo } from './git.address.js';
import type { Checkout, Repos } from './git.repos.js';

// Made-up repositories for the specs: on a forge, each one's default
// branch at a commit, its files' contents by path; and the clones kept.
export class FakeForge implements Repos {
  // by address: the commit its branch is at, and the tree there
  readonly branches = new Map<
    string,
    { oid: string; date: Date; files: Record<string, string> }
  >();
  readonly kept = new Set<string>();
  clones = 0;
  heads = 0;
  failing = new Set<string>();

  push(repo: string, oid: string, files: Record<string, string>, day = 1) {
    this.branches.set(repo, {
      oid,
      date: new Date(Date.UTC(2026, 10, day)),
      files,
    });
  }

  async head(repo: Repo) {
    this.heads++;
    const branch = this.branchOf(repo);
    return branch.oid;
  }

  async cached(repo: Repo, oid: string) {
    const branch = this.branchOf(repo);
    return this.kept.has(`${addressOf(repo)}@${oid}`) && branch.oid === oid
      ? this.checkoutOf(branch)
      : null;
  }

  async clone(repo: Repo) {
    this.clones++;
    const branch = this.branchOf(repo);
    this.kept.add(`${addressOf(repo)}@${branch.oid}`);
    return this.checkoutOf(branch);
  }

  async prune() {}

  private branchOf(repo: Repo) {
    const address = addressOf(repo);
    if (this.failing.has(address)) throw new Error('the forge answered 500');
    const branch = this.branches.get(address);
    if (!branch) throw new Error('the forge answered 404');
    return branch;
  }

  private checkoutOf(branch: {
    oid: string;
    date: Date;
    files: Record<string, string>;
  }): Checkout {
    return {
      oid: branch.oid,
      date: branch.date,
      files: Object.entries(branch.files).map(([path, body]) => ({
        path,
        // a blob's id is its content's
        oid: createHash('sha1').update(body).digest('hex'),
        size: Buffer.byteLength(body),
      })),
      open: (path) => Readable.from([Buffer.from(branch.files[path])]),
    };
  }
}

// What the hub would keep of one account's view, as it answers courses()
// and pass(): each course's items and files, gone ones dropped, and the
// files' contents by the version (size and date) they came for, which
// come once every pass of the run has ended.
export class RecordingIngest implements PortalIngest {
  catalog: CourseRecord[] = [];
  readonly items = new Map<string, ItemRecord>();
  readonly files = new Map<string, FileRecord>();
  readonly contents = new Map<string, { version: string; body: string }>();
  readonly log: string[] = [];
  saved: Json | null = null;
  private open = 0;

  private version = (record: FileRecord) =>
    `${record.size ?? ''}@${record.updatedAt?.toISOString() ?? ''}`;

  async courses(records: CourseRecord[]) {
    this.catalog = records;
    return { refused: [] };
  }

  async pass(course: string): Promise<CoursePass> {
    if (!this.catalog.some((c) => c.externalId === course))
      throw new Error(`course ${course} was never listed`);
    this.log.push(`pass ${course}`);
    this.open++;
    return {
      item: async (record) => {
        this.items.set(record.externalId, record);
      },
      file: async (record) => {
        this.files.set(record.externalId, record);
        const had = this.contents.get(record.externalId);
        return { fetch: had?.version !== this.version(record) };
      },
      end: async (gone) => {
        for (const id of gone?.files ?? []) {
          this.files.delete(id);
          this.contents.delete(id);
        }
        for (const id of gone?.items ?? []) this.items.delete(id);
        this.log.push(`end ${course}`);
        this.open--;
      },
      content: async (id, content) => {
        if (this.open) throw new Error('content before every pass ended');
        const body = await text(content);
        this.contents.set(id, {
          version: this.version(this.files.get(id)!),
          body,
        });
        this.log.push(`content ${id}`);
        const hash = createHash('sha256').update(body).digest('hex');
        return { hash: ContentHash.parse(hash) };
      },
    };
  }

  async state() {
    return this.saved;
  }

  async saveState(state: Json) {
    this.saved = structuredClone(state);
  }

  async course(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }

  async item(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }

  async file(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }

  async content(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }

  async removeItem(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }

  async removeFile(): Promise<never> {
    throw new Error('a requester sends what it sees as a whole');
  }
}
