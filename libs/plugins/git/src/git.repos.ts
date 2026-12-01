import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
  mkdir,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  utimes,
} from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import axios from 'axios';
import pLimit from 'p-limit';
import git, {
  type GitHttpRequest,
  type GitHttpResponse,
  type HttpClient,
} from 'isomorphic-git';
import { portalRequests } from '@app/plugin-sdk';
import { addressOf, cloneUrlOf, type Repo } from './git.address.js';
import type { TreeFile } from './git.files.js';
import { packedSizes } from './git.pack.js';

// how long the forge may take to say where a branch is, and to give a
// clone, whatever the run's own time; and to send nothing at all
const HEAD_MS = 30_000;
const CLONE_MS = 10 * 60_000;
const IDLE_MS = 60_000;
// a clone a run is making: one older than this was left by a run that died
const STALE_CLONE_MS = 2 * CLONE_MS;

// A repository's tree at one commit, cloned: its files, each with its
// blob's size, the commit's date, and a file's bytes, read off the pack
// only when asked for (nothing is checked out).
export interface Checkout {
  oid: string;
  date: Date;
  files: TreeFile[];
  // its bytes as they come, given up on `signal`
  open(path: string, signal?: AbortSignal): Readable;
}

// What the plugin asks of the forges and of the clones it keeps: a port,
// so a run is tested without either.
export interface Repos {
  // the commit the repository's default branch is at
  head(repo: Repo, signal: AbortSignal): Promise<string>;
  // its tree at `oid`, if a clone of it is kept
  cached(repo: Repo, oid: string): Promise<Checkout | null>;
  // its tree at `oid` where the forge's API lists it (ForgeRepos); else a
  // clone of its default branch as it is now, kept: at a newer commit than
  // head() said, if it moved on meanwhile
  clone(repo: Repo, signal: AbortSignal, oid?: string): Promise<Checkout>;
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
    // no bytes for this long, and the request is given up
    timeout: IDLE_MS,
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
// directory and renames it in place. Bare of a work tree: what's on disk
// is the pack, at most maxRepoBytes, never its blobs inflated. One clone
// at a time per process, as isomorphic-git holds the pack in memory.
export class IsoGitRepos implements Repos {
  private readonly cloning = pLimit(1);

  constructor(
    private readonly options: {
      root: string;
      userAgent: string;
      maxRepoBytes: number;
    },
  ) {}

  async head(repo: Repo, signal: AbortSignal) {
    const refs = await git.listServerRefs({
      http: this.http(AbortSignal.any([signal, AbortSignal.timeout(HEAD_MS)])),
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
      await stat(join(dir, '.git', 'HEAD'));
    } catch {
      return null;
    }
    const now = new Date();
    await utimes(dir, now, now);
    return this.checkoutOf(dir, oid);
  }

  clone(repo: Repo, signal: AbortSignal) {
    return this.cloning(() => this.cloneNow(repo, signal));
  }

  private async cloneNow(repo: Repo, signal: AbortSignal) {
    signal.throwIfAborted();
    const into = this.dirOf(repo);
    const temp = join(into, `.clone-${randomUUID()}`);
    await mkdir(into, { recursive: true });
    try {
      await git.clone({
        fs,
        http: this.http(
          AbortSignal.any([signal, AbortSignal.timeout(CLONE_MS)]),
        ),
        dir: temp,
        url: cloneUrlOf(repo),
        depth: 1,
        singleBranch: true,
        noTags: true,
        noCheckout: true,
      });
      const oid = await git.resolveRef({ fs, dir: temp, ref: 'HEAD' });
      const dir = join(into, oid);
      try {
        await rename(temp, dir);
      } catch (error) {
        // another run's clone of the same commit got there first
        if (!['EEXIST', 'ENOTEMPTY'].includes(codeOf(error))) throw error;
        await rm(temp, { recursive: true, force: true });
      }
      return this.checkoutOf(dir, oid);
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
  }

  // What can't be read or is gone already (another run's prune) is
  // skipped: pruning never fails a run. A repository's directory goes only
  // empty (rmdir), so a clone that just made it keeps it.
  async prune(days: number) {
    const before = Date.now() - days * 86_400_000;
    for (const repo of await entries(this.options.root)) {
      const dir = join(this.options.root, repo);
      for (const name of await entries(dir)) {
        const at = join(dir, name);
        const old = name.startsWith('.clone-')
          ? Date.now() - STALE_CLONE_MS
          : before;
        try {
          if ((await stat(at)).mtimeMs < old)
            await rm(at, { recursive: true, force: true });
        } catch {
          // gone meanwhile
        }
      }
      await rmdir(dir).catch(() => {});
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
  // each one's size its pack's
  private async checkoutOf(dir: string, oid: string): Promise<Checkout> {
    const { commit } = await git.readCommit({ fs, dir, oid });
    const sizes = await packedSizes(join(dir, '.git'));
    const files: TreeFile[] = [];
    await git.walk({
      fs,
      dir,
      trees: [git.TREE({ ref: oid })],
      map: async (path, [entry]) => {
        if (!entry || path === '.') return true;
        const type = await entry.type();
        if (type !== 'blob') return type === 'tree' ? true : null;
        if ((await entry.mode()) === 0o120000) return null;
        const blob = await entry.oid();
        // one not in the pack is no clone's: too large to tell
        files.push({ path, oid: blob, size: sizes.get(blob) ?? Infinity });
        return true;
      },
    });
    const byPath = new Map(files.map((f) => [f.path, f.oid]));
    return {
      oid,
      date: new Date(commit.committer.timestamp * 1000),
      files,
      open: (path) => {
        const blob = byPath.get(path);
        if (!blob) throw new Error('no such file in the tree');
        return Readable.from(
          (async function* () {
            yield Buffer.from(
              (await git.readBlob({ fs, dir, oid: blob })).blob,
            );
          })(),
        );
      },
    };
  }
}

const codeOf = (error: unknown) =>
  (error as NodeJS.ErrnoException | null)?.code ?? '';

// a directory's names, none if it isn't there
const entries = (dir: string) => readdir(dir).catch(() => [] as string[]);
