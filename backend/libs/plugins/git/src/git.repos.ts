import { createHash, randomUUID } from 'node:crypto';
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
import { Logger } from '@nestjs/common';
import axios, { AxiosError } from 'axios';
import pLimit from 'p-limit';
import {
  RateLimitedError,
  SourceDownError,
  SourceNotFoundError,
} from '@app/plugin-sdk';
import { addressOf, cloneUrlOf, type Repo } from './git.address.js';
import type { TreeFile } from './git.files.js';
// as Worker: the bundler makes a file of its own of what is named in
// `new Worker(new URL(...))`, by that name alone
import {
  GitProcess as Worker,
  RepoTooLargeError,
  type GitProcessOptions,
} from './git.process.js';

// how long the forge may take to say where a branch is, and to give a
// clone, whatever the run's own time; and a kept clone's list and one part
// of a file, to be read
const HEAD_MS = 30_000;
const CLONE_MS = 10 * 60_000;
const READ_MS = 60_000;
// a clone a run is making: one older than this was left by a run that died
const STALE_CLONE_MS = 2 * CLONE_MS;
// What a process may take: one that clones and reads a repository about
// 1 GB, more with a larger maxRepoBytes, one that asks where a branch is a
// quarter of it. So many at once.
const repoMemory = (maxRepoBytes: number) => ({
  // a pack is held some four times over while it's indexed
  dataMb: Math.max(980, 180 + (4 * maxRepoBytes) / 1024 / 1024),
  heapMb: 512,
});
const HEAD_MEMORY = { dataMb: 212, heapMb: 128 };
const MAX_REPOS = 2;
const MAX_HEADS = 4;

// A repository's tree at one commit, received from the forge: its files,
// each with its blob's size, and a file's bytes, read only when asked for
// (nothing is checked out).
export interface Checkout {
  oid: string;
  files: TreeFile[];
  // its bytes as they come, given up on `signal`
  open(path: string, signal?: AbortSignal): Readable;
  // no more of it is read: always called, whatever went wrong
  close(): Promise<void>;
}

// Where a repository's default branch is: its commit, and its name when
// the forge says it (a page's address is on the branch, never the commit)
export interface Head {
  oid: string;
  branch?: string;
}

// What the plugin asks of the forges and of the clones it keeps: a port,
// so a run is tested without either. A forge's answers come as the sdk's
// source errors: no such public repository (not_found), a limit on
// requests, the forge away (down).
export abstract class Repos {
  // where the repository's default branch is
  abstract head(repo: Repo, signal: AbortSignal): Promise<Head>;
  // its tree at `oid`, if a clone or a listing of it is kept
  abstract cached(
    repo: Repo,
    oid: string,
    signal: AbortSignal,
  ): Promise<Checkout | null>;
  // its tree at `oid` where the forge's API lists it (ForgeRepos); else a
  // clone of its default branch as it is now, kept: at a newer commit than
  // head() said, if it moved on meanwhile
  abstract clone(
    repo: Repo,
    signal: AbortSignal,
    oid?: string,
  ): Promise<Checkout>;
  // clones no run used for `days` go
  abstract prune(days: number): Promise<void>;
}

// what git's process failed with, as the sdk's source errors: forges
// answer 401 for a repository that isn't there or isn't public
export function forgeErrorOf(error: unknown, repo: Repo): unknown {
  const { code, data } = (error ?? {}) as {
    code?: string;
    data?: { statusCode?: number };
  };
  const cause = { cause: error };
  if (code === 'TooLarge')
    return new RepoTooLargeError((error as Error).message, cause);
  // axios's word for an answer past maxContentLength
  if (code === AxiosError.ERR_BAD_RESPONSE)
    return new RepoTooLargeError(
      `${addressOf(repo)} is larger than this hub reads`,
      cause,
    );
  if (axios.isAxiosError(error))
    return new SourceDownError(`${repo.host}: ${code ?? 'no answer'}`, cause);
  if (code !== 'HttpError') return error;
  const status = data?.statusCode ?? 0;
  if ([401, 403, 404, 410].includes(status))
    return new SourceNotFoundError(
      `${addressOf(repo)}: no such public repository`,
      { cause: error },
    );
  if (status === 429) return new RateLimitedError(undefined, { cause: error });
  return new SourceDownError(`${repo.host} answered ${status}`, {
    cause: error,
  });
}

// Clones kept under `root`, one directory per repository (by a hash of its
// address) and commit: a commit's tree never changes, so the accounts'
// runs share them, and one that clones while another reads makes a new
// directory and renames it in place. Bare of a work tree: what's on disk
// is the pack, at most maxRepoBytes, never its blobs inflated. What a forge
// sent is only ever opened in a process of its own (GitProcess), one for
// all a run does with a repository; one clone is made at a time.
export class IsoGitRepos extends Repos {
  private readonly logger = new Logger(IsoGitRepos.name);
  private readonly heads = pLimit(MAX_HEADS);
  private readonly cloning = pLimit(1);
  private readonly reading = pLimit(MAX_REPOS);

  constructor(
    private readonly options: {
      root: string;
      userAgent: string;
      maxRepoBytes: number;
      // for a spec
      process?: Partial<Omit<GitProcessOptions, 'signal'>>;
    },
  ) {
    super();
  }

  async head(repo: Repo, signal: AbortSignal): Promise<Head> {
    const head = await this.heads(async () => {
      signal.throwIfAborted();
      const git = this.start(signal, HEAD_MEMORY);
      try {
        return await git.call(
          'head',
          { url: cloneUrlOf(repo), userAgent: this.options.userAgent },
          HEAD_MS,
          () => new SourceDownError(`${repo.host} did not answer in time`),
        );
      } catch (error) {
        throw forgeErrorOf(error, repo);
      } finally {
        await git.close();
      }
    });
    // an empty repository
    if (!head)
      throw new SourceNotFoundError(`${addressOf(repo)} has no default branch`);
    checkOid(repo, head.oid);
    const branch = head.target?.replace(/^refs\/heads\//, '');
    return { oid: head.oid, ...(branch && { branch }) };
  }

  async cached(repo: Repo, oid: string, signal: AbortSignal) {
    const dir = join(this.dirOf(repo), oid);
    try {
      await stat(join(dir, '.git', 'HEAD'));
    } catch {
      return null;
    }
    const now = new Date();
    await utimes(dir, now, now);
    try {
      return await this.checkout(repo, signal, async (git) => ({
        dir,
        oid,
        files: await git.call('list', { dir, oid }, READ_MS),
      }));
    } catch (error) {
      if (signal.aborted || error instanceof RepoTooLargeError) throw error;
      // damaged on the disk: cloned anew
      this.logger.warn(
        `a clone of ${addressOf(repo)} can't be read: ${(error as Error).message}`,
      );
      await rm(dir, { recursive: true, force: true });
      return null;
    }
  }

  clone(repo: Repo, signal: AbortSignal) {
    return this.cloning(() =>
      this.checkout(repo, signal, (git) => this.cloneNow(repo, git)),
    );
  }

  // kept only once its files are listed
  private async cloneNow(repo: Repo, git: Worker) {
    const into = this.dirOf(repo);
    const temp = join(into, `.clone-${randomUUID()}`);
    await mkdir(into, { recursive: true });
    try {
      const { userAgent, maxRepoBytes: maxBytes } = this.options;
      const oid = await git.call(
        'clone',
        { url: cloneUrlOf(repo), dir: temp, userAgent, maxBytes },
        CLONE_MS,
        () =>
          new SourceDownError(
            `${repo.host} took too long to send the repository`,
          ),
      );
      checkOid(repo, oid);
      const files = await git.call('list', { dir: temp, oid }, READ_MS);
      const dir = join(into, oid);
      try {
        await rename(temp, dir);
      } catch (error) {
        // another run's clone of the same commit got there first
        if (!['EEXIST', 'ENOTEMPTY'].includes(codeOf(error))) throw error;
        await rm(temp, { recursive: true, force: true });
      }
      return { dir, oid, files };
    } catch (error) {
      // it writes there till it ends
      await git.close();
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
  }

  // A tree that `open` gives, with the process that reads its files till
  // it's closed; it waits for its turn, as many as MAX_REPOS at once
  private async checkout(
    repo: Repo,
    signal: AbortSignal,
    open: (
      git: Worker,
    ) => Promise<{ dir: string; oid: string; files: TreeFile[] }>,
  ): Promise<Checkout> {
    const done = Promise.withResolvers<void>();
    await new Promise<void>((resolve) => {
      void this.reading(() => {
        resolve();
        return done.promise;
      });
    });
    let git: Worker | undefined;
    const close = async () => {
      await git?.close();
      done.resolve();
    };
    try {
      signal.throwIfAborted();
      git = this.start(signal, repoMemory(this.options.maxRepoBytes));
      const { dir, oid, files } = await open(git);
      const byPath = new Map(files.map((f) => [f.path, f.oid]));
      return {
        oid,
        files,
        open: (path) => {
          const blob = byPath.get(path);
          if (!blob) throw new Error('no such file in the tree');
          return Readable.from(partsOf(git!, dir, blob));
        },
        close,
      };
    } catch (error) {
      await close();
      throw forgeErrorOf(error, repo);
    }
  }

  private start(signal: AbortSignal, memory: typeof HEAD_MEMORY) {
    return new Worker(new URL('./git.child.ts', import.meta.url), {
      signal,
      ...memory,
      ...this.options.process,
    });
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
}

// a file's bytes, the next part asked for once the last is taken
async function* partsOf(git: Worker, dir: string, oid: string) {
  for (let at = 0; ;) {
    const part = await git.call('read', { dir, oid, at }, READ_MS);
    if (!part.length) return;
    at += part.length;
    yield Buffer.from(part);
  }
}

// a commit's id names its directory here: a forge's answer that isn't one
// goes no further
function checkOid(repo: Repo, oid: string) {
  if (!/^[0-9a-f]{40}$/.test(oid))
    throw new SourceDownError(`${repo.host} named no commit`);
}

const codeOf = (error: unknown) =>
  (error as NodeJS.ErrnoException | null)?.code ?? '';

// a directory's names, none if it isn't there
const entries = (dir: string) => readdir(dir).catch(() => [] as string[]);
