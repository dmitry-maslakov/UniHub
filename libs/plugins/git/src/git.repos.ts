import { createHash, randomUUID } from 'node:crypto';
import fs, { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import axios from 'axios';
import git, {
  type GitHttpRequest,
  type GitHttpResponse,
  type HttpClient,
} from 'isomorphic-git';
import { portalRequests } from '@app/plugin-sdk';
import { addressOf, cloneUrlOf, type Repo } from './git.address.js';
import type { TreeFile } from './git.files.js';

// a tree's path that stays in the clone: a hostile repository's tree may
// name ../ (git refuses to check one out; this doesn't count on that)
const inside = (dir: string, path: string) => {
  const at = resolve(dir, path);
  return at.startsWith(resolve(dir) + sep);
};

// A repository's tree at one commit, cloned: its files, the commit's date,
// and each file's bytes.
export interface Checkout {
  oid: string;
  date: Date;
  files: TreeFile[];
  open(path: string): Readable;
}

// What the plugin asks of the forges and of the clones it keeps: a port,
// so a run is tested without either.
export interface Repos {
  // the commit the repository's default branch is at
  head(repo: Repo, signal: AbortSignal): Promise<string>;
  // its tree at `oid`, if a clone of it is kept
  cached(repo: Repo, oid: string): Promise<Checkout | null>;
  // a clone of its default branch as it is now, kept: at a newer commit
  // than head() said, if it moved on meanwhile
  clone(repo: Repo, signal: AbortSignal): Promise<Checkout>;
  // clones no run used for `days` go
  prune(days: number): Promise<void>;
}

// isomorphic-git's requests, through the sdk's guarded agents: an https
// address on a public one, no proxy, redirects capped; a pack past
// `maxBytes` is cut. Its body comes as a stream.
export function guardedHttp(options: {
  userAgent: string;
  maxBytes: number;
  signal: AbortSignal;
}): HttpClient {
  const client = axios.create({
    ...portalRequests,
    maxContentLength: options.maxBytes,
    responseType: 'stream',
    validateStatus: () => true,
  });
  return {
    async request({
      url,
      method = 'GET',
      headers = {},
      body,
    }: GitHttpRequest): Promise<GitHttpResponse> {
      const chunks: Uint8Array[] = [];
      if (body) for await (const chunk of body) chunks.push(chunk);
      const answer = await client.request<Readable>({
        url,
        method,
        headers: { ...headers, 'user-agent': options.userAgent },
        data: chunks.length ? Buffer.concat(chunks) : undefined,
        signal: options.signal,
      });
      return {
        url: answer.request?.res?.responseUrl ?? url,
        method,
        statusCode: answer.status,
        statusMessage: answer.statusText,
        headers: Object.fromEntries(
          Object.entries(answer.headers).map(([k, v]) => [k, String(v)]),
        ),
        body: answer.data[Symbol.asyncIterator](),
      };
    },
  };
}

// Clones kept under `root`, one directory per repository (by a hash of its
// address) and commit: a commit's tree never changes, so the accounts'
// runs share them, and one that clones while another reads makes a new
// directory and renames it in place.
export class IsoGitRepos implements Repos {
  constructor(
    private readonly options: {
      root: string;
      userAgent: string;
      maxRepoBytes: number;
    },
  ) {}

  async head(repo: Repo, signal: AbortSignal) {
    const refs = await git.listServerRefs({
      http: this.http(signal),
      url: cloneUrlOf(repo),
      protocolVersion: 2,
      prefix: 'HEAD',
      symrefs: true,
    });
    const head = refs.find((r) => r.ref === 'HEAD');
    if (!head) throw new Error(`${addressOf(repo)} has no default branch`);
    return head.oid;
  }

  async cached(repo: Repo, oid: string) {
    const dir = join(this.dirOf(repo), oid);
    try {
      await stat(join(dir, '.git'));
    } catch {
      return null;
    }
    const now = new Date();
    await utimes(dir, now, now);
    return this.checkoutOf(dir, oid);
  }

  async clone(repo: Repo, signal: AbortSignal) {
    const into = this.dirOf(repo);
    const temp = join(into, `.clone-${randomUUID()}`);
    await mkdir(into, { recursive: true });
    try {
      await git.clone({
        fs,
        http: this.http(signal),
        dir: temp,
        url: cloneUrlOf(repo),
        depth: 1,
        singleBranch: true,
        noTags: true,
      });
      const oid = await git.resolveRef({ fs, dir: temp, ref: 'HEAD' });
      const dir = join(into, oid);
      try {
        await rename(temp, dir);
      } catch {
        // another run's clone of the same commit got there first
        await rm(temp, { recursive: true, force: true });
      }
      return this.checkoutOf(dir, oid);
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
  }

  async prune(days: number) {
    const before = Date.now() - days * 86_400_000;
    let repos: string[];
    try {
      repos = await readdir(this.options.root);
    } catch {
      return;
    }
    for (const repo of repos) {
      const dir = join(this.options.root, repo);
      for (const commit of await readdir(dir)) {
        const at = join(dir, commit);
        if ((await stat(at)).mtimeMs < before)
          await rm(at, { recursive: true, force: true });
      }
      if (!(await readdir(dir)).length) await rm(dir, { recursive: true });
    }
  }

  private dirOf(repo: Repo) {
    const hash = createHash('sha256').update(addressOf(repo)).digest('hex');
    return join(this.options.root, hash.slice(0, 32));
  }

  private http(signal: AbortSignal) {
    return guardedHttp({
      userAgent: this.options.userAgent,
      maxBytes: this.options.maxRepoBytes,
      signal,
    });
  }

  // the commit's blobs, as the tree has them (no symlinks, no submodules),
  // each one's size the file's checked out
  private async checkoutOf(dir: string, oid: string): Promise<Checkout> {
    const { commit } = await git.readCommit({ fs, dir, oid });
    const files: TreeFile[] = [];
    await git.walk({
      fs,
      dir,
      trees: [git.TREE({ ref: oid })],
      map: async (path, [entry]) => {
        if (!entry || path === '.') return true;
        const type = await entry.type();
        if (type !== 'blob') return type === 'tree' ? true : null;
        if ((await entry.mode()) === 0o120000 || !inside(dir, path))
          return null;
        const { size } = await stat(join(dir, path));
        files.push({ path, oid: await entry.oid(), size });
        return true;
      },
    });
    return {
      oid,
      date: new Date(commit.committer.timestamp * 1000),
      files,
      open: (path) => {
        if (!inside(dir, path)) throw new Error('a path outside the clone');
        return createReadStream(join(dir, path));
      },
    };
  }
}
