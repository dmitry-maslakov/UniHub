import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline, Transform, type Readable } from 'node:stream';
import axios, { type AxiosInstance } from 'axios';
import {
  portalRequests,
  RateLimitedError,
  retryAfterOf,
  SourceDownError,
  SourceNotFoundError,
} from '@app/plugin-sdk';
import { addressOf, type Repo } from './git.address.js';
import type { TreeFile } from './git.files.js';
import { Repos, type Checkout } from './git.repos.js';

// how long a forge may take to answer a listing, and to send nothing at
// all while a file comes
const LIST_MS = 60_000;
const IDLE_MS = 60_000;
// a listing past this is a repository no hub reads (GitHub's own cap is
// 7 MB, 100,000 entries)
const MAX_LISTING_BYTES = 32 * 1024 * 1024;
// Gitea's trees, a page at a time
const GITEA_PAGE = 1000;
const MAX_PAGES = 1000;

// The forges whose API lists a commit's tree with each blob's size, and
// serves each file by its own address: a repository there is read without
// a clone, whatever its size, a file at a time.
export const LISTED_HOSTS = new Set(['github.com', 'codeberg.org']);

interface Listing {
  oid: string;
  files: TreeFile[];
}

// A repository the forge lists in part: no run can list it whole, so none
// names its set. Access stays as it was (a source that can't be read now),
// and the run's failure says why to whoever added it.
export class ForgeRefusedError extends SourceDownError {}

// What a forge's API answers of a commit: its tree's blobs (no symlinks, no
// submodules); and where a file of it is.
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
    const commit = await this.get<{ tree: { sha: string } }>(
      `${api}/git/commits/${oid}`,
      signal,
    );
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
      await this.http.get<{ commit: { tree: { sha: string } } }>(
        `${api}/git/commits/${oid}?stat=false&files=false`,
        { signal },
      ),
      api,
    );
    const files: TreeFile[] = [];
    let seen = 0;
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
      // as many as the instance gives a page, whatever was asked
      const entries = tree.tree ?? [];
      seen += entries.length;
      for (const e of entries)
        if (e.type === 'blob' && e.mode !== '120000')
          files.push({ path: e.path, oid: e.sha, size: e.size });
      if (seen >= tree.total_count) break;
      if (!entries.length || page >= MAX_PAGES)
        throw new ForgeRefusedError(
          `${this.host} listed ${seen} of ${tree.total_count} entries`,
        );
    }
    return { oid, files };
  }

  rawUrl(repo: Repo, oid: string, path: string) {
    return `${addressOf(repo)}/raw/commit/${oid}/${encodePath(path)}`;
  }
}

// A forge's limit on requests without a token (GitHub's 60 an hour, its
// secondary limits, raw's): the run ends, the next one waits as long as
// the forge says.
const limited = (answer: {
  status: number;
  headers: Record<string, unknown>;
}) =>
  (answer.status === 403 || answer.status === 429) &&
  (answer.headers['x-ratelimit-remaining'] === '0' ||
    answer.headers['retry-after'] !== undefined ||
    answer.status === 429);

function answerOf<T>(
  answer: { status: number; headers: Record<string, unknown>; data: T },
  url: string,
): T {
  const host = new URL(url).host;
  if (limited(answer))
    throw new RateLimitedError(
      retryAfterOf(answer.headers['retry-after'] as string | undefined),
    );
  if (answer.status === 404)
    throw new SourceNotFoundError(`${host}: no such public repository`);
  if (answer.status >= 400)
    throw new SourceDownError(`${host} answered ${answer.status}`);
  return answer.data;
}

// A file of a listed tree that the forge doesn't give: the tree is no
// less there, so it says the forge is away, never that the repository is
// gone
function fileAnswerOf(
  answer: { status: number; headers: Record<string, unknown> },
  url: string,
) {
  try {
    answerOf({ ...answer, data: null }, url);
  } catch (error) {
    if (!(error instanceof SourceNotFoundError)) throw error;
    throw new SourceDownError(`${new URL(url).host} lost a file of the tree`);
  }
}

// Repositories on GitHub and Codeberg read through their API (README, Git
// repositories): a commit's listing kept as a file under `root` (beside
// the clones of the others, so the same prune takes both), each file
// fetched only when the hub asks for it, past `maxFileBytes` cut. Every
// other forge's, and every branch head, are `clones`'.
export class ForgeRepos extends Repos {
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
    super();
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

  async cached(repo: Repo, oid: string, signal: AbortSignal) {
    const forge = this.forges.get(repo.host);
    if (!forge) return this.clones.cached(repo, oid, signal);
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
    const at = oid ?? (await this.clones.head(repo, signal)).oid;
    // Only the branch's head (ls-remote) says a repository is gone: a
    // commit or tree it just announced that the API doesn't find is the
    // forge lagging or a replica behind, never the repository away
    const listing = await forge
      .list(
        repo,
        at,
        AbortSignal.any([signal, AbortSignal.timeout(2 * LIST_MS)]),
      )
      .catch((error: unknown) => {
        if (!(error instanceof SourceNotFoundError)) throw error;
        throw new SourceDownError(`${repo.host} lost the listing of ${at}`, {
          cause: error,
        });
      });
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
      files: listing.files.map((f) => ({ ...f, size: f.size ?? Infinity })),
      open: (path, signal) => {
        if (!known.has(path)) throw new Error('no such file in the tree');
        return this.fetch(forge.rawUrl(repo, listing.oid, path), signal);
      },
      close: async () => {},
    };
  }

  // A file's bytes as they come, never past maxFileBytes: given up once
  // nothing comes for IDLE_MS, on the run's signal, or once its reader
  // stops (the request is aborted, its socket freed).
  private fetch(url: string, signal?: AbortSignal): Readable {
    const max = this.options.maxFileBytes;
    const stop = new AbortController();
    let idle: NodeJS.Timeout | undefined;
    const wait = () => {
      clearTimeout(idle);
      idle = setTimeout(
        () => out.destroy(new Error('no bytes for a minute')),
        IDLE_MS,
      );
    };
    let size = 0;
    const out = new Transform({
      transform(chunk: Buffer, _, done) {
        wait();
        size += chunk.length;
        if (size > max) done(new Error('a file larger than its listing said'));
        else done(null, chunk);
      },
    });
    out.once('close', () => {
      clearTimeout(idle);
      stop.abort();
    });
    wait();
    this.http
      .get<Readable>(url, {
        responseType: 'stream',
        maxContentLength: max,
        signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal,
      })
      .then((answer) => {
        if (answer.status >= 400) {
          answer.data.destroy();
          fileAnswerOf(answer, url);
        }
        pipeline(answer.data, out, () => {});
      })
      .catch((error: Error) => out.destroy(error));
    return out;
  }

  private fileOf(repo: Repo, oid: string) {
    const hash = createHash('sha256').update(addressOf(repo)).digest('hex');
    return join(this.options.root, hash.slice(0, 32), `${oid}.json`);
  }
}
