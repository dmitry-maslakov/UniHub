import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import axios, { type AxiosInstance } from 'axios';
import { portalRequests } from '@app/plugin-sdk';
import { addressOf, type Repo } from './git.address.js';
import type { TreeFile } from './git.files.js';
import type { Checkout, Repos } from './git.repos.js';

// how long a forge may take to answer a listing, and to send nothing at
// all while a file comes
const LIST_MS = 60_000;
const IDLE_MS = 60_000;
// a listing past this is a repository no hub reads (GitHub's own cap is
// 7 MB, 100,000 entries)
const MAX_LISTING_BYTES = 32 * 1024 * 1024;
// Gitea's trees, a page at a time
const GITEA_PAGE = 1000;

// The forges whose API lists a commit's tree with each blob's size, and
// serves each file by its own address: a repository there is read without
// a clone, whatever its size, a file at a time.
export const LISTED_HOSTS = new Set(['github.com', 'codeberg.org']);

interface Listing {
  oid: string;
  date: string;
  files: TreeFile[];
}

// A repository too large, or a forge that refuses: said to whoever asked
// for it, as it is.
export class ForgeRefusedError extends Error {}

// What a forge's API answers of a commit: its date and its tree's blobs
// (no symlinks, no submodules); and where a file of it is.
interface Forge {
  list(repo: Repo, oid: string, signal: AbortSignal): Promise<Listing>;
  rawUrl(repo: Repo, oid: string, path: string): string;
}

const encodePath = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/');

class GitHub implements Forge {
  constructor(private readonly http: AxiosInstance) {}

  async list(repo: Repo, oid: string, signal: AbortSignal) {
    const api = `https://api.github.com/repos/${repo.path}`;
    const commit = await this.get<{
      committer: { date: string };
      tree: { sha: string };
    }>(`${api}/git/commits/${oid}`, signal);
    const tree = await this.get<{
      truncated: boolean;
      tree: {
        path: string;
        mode: string;
        type: string;
        sha: string;
        size?: number;
      }[];
    }>(`${api}/git/trees/${commit.tree.sha}?recursive=1`, signal);
    if (tree.truncated)
      throw new ForgeRefusedError(
        'more files than GitHub lists at once (100,000)',
      );
    return {
      oid,
      date: commit.committer.date,
      files: tree.tree
        .filter((e) => e.type === 'blob' && e.mode !== '120000')
        .map((e) => ({ path: e.path, oid: e.sha, size: e.size ?? Infinity })),
    };
  }

  rawUrl(repo: Repo, oid: string, path: string) {
    return `https://raw.githubusercontent.com/${repo.path}/${oid}/${encodePath(path)}`;
  }

  private async get<T>(url: string, signal: AbortSignal) {
    const answer = await this.http.get<T>(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
      signal,
    });
    if (
      (answer.status === 403 || answer.status === 429) &&
      answer.headers['x-ratelimit-remaining'] === '0'
    )
      throw new Error("GitHub's limit for requests without a token: next run");
    return answerOf(answer, url);
  }
}

class Gitea implements Forge {
  constructor(
    private readonly http: AxiosInstance,
    private readonly host: string,
  ) {}

  async list(repo: Repo, oid: string, signal: AbortSignal) {
    const api = `https://${this.host}/api/v1/repos/${repo.path}`;
    const commit = answerOf(
      await this.http.get<{
        commit: { committer: { date: string }; tree: { sha: string } };
      }>(`${api}/git/commits/${oid}?stat=false&files=false`, { signal }),
      api,
    );
    const files: TreeFile[] = [];
    for (let page = 1; ; page++) {
      const url = `${api}/git/trees/${commit.commit.tree.sha}?recursive=true&per_page=${GITEA_PAGE}&page=${page}`;
      const tree = answerOf(
        await this.http.get<{
          total_count: number;
          tree:
            | {
                path: string;
                mode: string;
                type: string;
                sha: string;
                size: number;
              }[]
            | null;
        }>(url, { signal }),
        api,
      );
      const entries = tree.tree ?? [];
      for (const e of entries)
        if (e.type === 'blob' && e.mode !== '120000')
          files.push({ path: e.path, oid: e.sha, size: e.size });
      if (!entries.length || page * GITEA_PAGE >= tree.total_count) break;
    }
    return { oid, date: commit.commit.committer.date, files };
  }

  rawUrl(repo: Repo, oid: string, path: string) {
    return `${addressOf(repo)}/raw/commit/${oid}/${encodePath(path)}`;
  }
}

function answerOf<T>(answer: { status: number; data: T }, url: string): T {
  if (answer.status === 404)
    throw new ForgeRefusedError('no such public repository');
  if (answer.status >= 400)
    throw new Error(`${new URL(url).host} answered ${answer.status}`);
  return answer.data;
}

// Repositories on GitHub and Codeberg read through their API (README, Git
// repositories): a commit's listing kept as a file under `root` (beside
// the clones of the others, so the same prune takes both), each file
// fetched only when the hub asks for it, past `maxFileBytes` cut. Every
// other forge's, and every branch head, are `clones`'.
export class ForgeRepos implements Repos {
  private readonly http: AxiosInstance;
  private readonly forges: Map<string, Forge>;

  constructor(
    private readonly clones: Repos,
    private readonly options: {
      root: string;
      userAgent: string;
      maxFileBytes: number;
    },
  ) {
    this.http = axios.create({
      ...portalRequests,
      maxContentLength: MAX_LISTING_BYTES,
      timeout: LIST_MS,
      headers: { 'user-agent': options.userAgent },
      validateStatus: () => true,
    });
    this.forges = new Map<string, Forge>([
      ['github.com', new GitHub(this.http)],
      ['codeberg.org', new Gitea(this.http, 'codeberg.org')],
    ]);
  }

  head(repo: Repo, signal: AbortSignal) {
    return this.clones.head(repo, signal);
  }

  async cached(repo: Repo, oid: string) {
    const forge = this.forges.get(repo.host);
    if (!forge) return this.clones.cached(repo, oid);
    const file = this.fileOf(repo, oid);
    let listing: Listing;
    try {
      listing = JSON.parse(await readFile(file, 'utf8')) as Listing;
    } catch {
      return null;
    }
    const now = new Date();
    await utimes(file, now, now).catch(() => {});
    return this.checkoutOf(forge, repo, listing);
  }

  async clone(repo: Repo, signal: AbortSignal, oid?: string) {
    const forge = this.forges.get(repo.host);
    if (!forge) return this.clones.clone(repo, signal);
    const at = oid ?? (await this.clones.head(repo, signal));
    const listing = await forge.list(
      repo,
      at,
      AbortSignal.any([signal, AbortSignal.timeout(2 * LIST_MS)]),
    );
    const file = this.fileOf(repo, at);
    await mkdir(join(file, '..'), { recursive: true });
    // whole or not at all: another run reads it meanwhile
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, JSON.stringify(listing));
    await rename(temp, file);
    return this.checkoutOf(forge, repo, listing);
  }

  prune(days: number) {
    return this.clones.prune(days);
  }

  private checkoutOf(forge: Forge, repo: Repo, listing: Listing): Checkout {
    const known = new Set(listing.files.map((f) => f.path));
    return {
      oid: listing.oid,
      date: new Date(listing.date),
      files: listing.files.map((f) => ({ ...f, size: f.size ?? Infinity })),
      open: (path) => {
        if (!known.has(path)) throw new Error('no such file in the tree');
        return this.fetch(forge.rawUrl(repo, listing.oid, path));
      },
    };
  }

  // a file's bytes as they come, never past maxFileBytes
  private fetch(url: string): Readable {
    const out = new PassThrough();
    void (async () => {
      try {
        const answer = await this.http.get<Readable>(url, {
          responseType: 'stream',
          maxContentLength: this.options.maxFileBytes,
          timeout: IDLE_MS,
        });
        if (answer.status >= 400) {
          answer.data.destroy();
          throw new Error(`${new URL(url).host} answered ${answer.status}`);
        }
        let size = 0;
        for await (const chunk of answer.data as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > this.options.maxFileBytes) {
            answer.data.destroy();
            throw new Error('a file larger than its listing said');
          }
          if (!out.write(chunk))
            await new Promise((done) => out.once('drain', done));
        }
        out.end();
      } catch (error) {
        out.destroy(error as Error);
      }
    })();
    return out;
  }

  private fileOf(repo: Repo, oid: string) {
    const hash = createHash('sha256').update(addressOf(repo)).digest('hex');
    return join(this.options.root, hash.slice(0, 32), `${oid}.json`);
  }
}
