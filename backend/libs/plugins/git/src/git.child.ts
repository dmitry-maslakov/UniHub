import fs from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import axios from 'axios';
import git, {
  type GitHttpRequest,
  type GitHttpResponse,
  type HttpClient,
} from 'isomorphic-git';
// the sdk's guard by its file: node can't load the sdk's index as it is
// oxlint-disable-next-line no-restricted-imports
import { portalRequests } from '../../../plugin-sdk/src/http.ts';
import type { TreeFile } from './git.files.ts';
import { packedSizes } from './git.pack.ts';

// Run by GitProcess, in a process of its own: all that isomorphic-git does
// with what a forge sends, one call at a time. Imports of this repo are by
// relative .ts paths: in tests node runs it as it is, types stripped.

// no bytes from the forge for this long, and the request is given up
const IDLE_MS = 60_000;
// a forge's list of a repository's branches and tags
const MAX_REFS_BYTES = 32 * 1024 * 1024;
// a tree's files and folders, as many as GitHub lists, and all their paths
const MAX_ENTRIES = 100_000;
const MAX_PATHS = 16 * 1024 * 1024;
// a file's bytes sent with one answer
const PART_BYTES = 1024 * 1024;
// isomorphic-git keeps what it reads in the cache it's given: past this
// much read, a new one
const MAX_CACHED = 64 * 1024 * 1024;

const tooLarge = (message: string) =>
  Object.assign(new Error(message), { code: 'TooLarge' });

// isomorphic-git's requests, through the sdk's guarded agents: an https
// address on a public one, no proxy, redirects capped; an answer past
// `maxBytes` is cut. Its body comes as a stream.
function guardedHttp(options: {
  userAgent: string;
  maxBytes: number;
}): HttpClient {
  const client = axios.create({
    ...portalRequests,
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
        // refs are asked for with a GET, a pack with a POST
        maxContentLength: method === 'GET' ? MAX_REFS_BYTES : options.maxBytes,
        headers: { ...headers, 'user-agent': options.userAgent },
        data: chunks.length ? Buffer.concat(chunks) : undefined,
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

let cache = {};
let cached = 0;
let blob: { oid: string; data: Uint8Array } | undefined;

const calls = {
  // where the default branch is, none in an empty repository
  async head({ url, userAgent }: { url: string; userAgent: string }) {
    const refs = await git.listServerRefs({
      http: guardedHttp({ userAgent, maxBytes: MAX_REFS_BYTES }),
      url,
      protocolVersion: 2,
      prefix: 'HEAD',
      symrefs: true,
    });
    const head = refs.find((r) => r.ref === 'HEAD');
    return head && { oid: head.oid, target: head.target };
  },

  // the default branch's last commit, into `dir`
  async clone(input: {
    url: string;
    dir: string;
    userAgent: string;
    maxBytes: number;
  }) {
    const { url, dir } = input;
    await git.clone({
      fs,
      http: guardedHttp(input),
      dir,
      url,
      depth: 1,
      singleBranch: true,
      noTags: true,
      noCheckout: true,
    });
    return git.resolveRef({ fs, dir, ref: 'HEAD' });
  },

  // the commit's blobs, as the tree has them (no symlinks, no submodules),
  // each one's size its pack's
  async list({ dir, oid }: { dir: string; oid: string }) {
    const sizes = await packedSizes(join(dir, '.git'));
    const files: TreeFile[] = [];
    const folders = [{ path: '', oid }];
    let entries = 0;
    let paths = 0;
    for (let folder = folders.pop(); folder; folder = folders.pop()) {
      const { tree } = await git.readTree({ fs, dir, oid: folder.oid, cache });
      for (const entry of tree) {
        const path = folder.path + entry.path;
        paths += path.length;
        if (++entries > MAX_ENTRIES || paths > MAX_PATHS)
          throw tooLarge(`the repository has more than ${MAX_ENTRIES} files`);
        if (entry.type === 'tree')
          folders.push({ path: `${path}/`, oid: entry.oid });
        else if (entry.type === 'blob' && entry.mode !== '120000')
          // one not in the pack is no clone's: too large to tell
          files.push({
            path,
            oid: entry.oid,
            size: sizes.get(entry.oid) ?? Infinity,
          });
      }
    }
    // a pack is cached by its path, and a clone just listed is renamed
    cache = {};
    return files;
  },

  // a blob's bytes from `at` on, a part of them; none past its end
  async read({ dir, oid, at }: { dir: string; oid: string; at: number }) {
    if (blob?.oid !== oid) {
      if (cached > MAX_CACHED) {
        cache = {};
        cached = 0;
      }
      const { blob: data } = await git.readBlob({ fs, dir, oid, cache });
      cached += data.length;
      blob = { oid, data };
    }
    return blob.data.subarray(at, at + PART_BYTES);
  },
};

export type GitCalls = typeof calls;
export interface GitCall {
  name: keyof GitCalls;
  input: never;
}
export type GitAnswer =
  | { result: unknown }
  | {
      error: {
        message: string;
        code?: string;
        isAxiosError?: boolean;
        data?: { statusCode?: number };
      };
    };

process.on('message', ({ name, input }: GitCall) => {
  calls[name](input).then(
    (result) => process.send!({ result } satisfies GitAnswer),
    (error: Error & { code?: string; data?: { statusCode?: number } }) => {
      // the limit reached, as a heap that's full: the process ends
      if (error instanceof RangeError && /alloc/i.test(error.message))
        process.abort();
      const { message, code, data } = error;
      process.send!({
        error: {
          message,
          code,
          isAxiosError: axios.isAxiosError(error),
          data: { statusCode: data?.statusCode },
        },
      } satisfies GitAnswer);
    },
  );
});
// the hub is gone
process.on('disconnect', () => process.exit());
