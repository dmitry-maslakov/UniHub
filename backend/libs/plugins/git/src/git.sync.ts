import { posix } from 'node:path';
import type { Logger } from '@nestjs/common';
import type { RunContext, RunItem } from '@app/plugin-sdk';
import {
  addressOf,
  keyOf,
  pageUrlOf,
  RepoAddressError,
  repoOf,
  textOf,
  type Repo,
} from './git.address.js';
import { choose, readmeOf } from './git.files.js';
import type { Checkout, Head, Repos } from './git.repos.js';
import { stateOf } from './git.state.js';

// a README past this is a text of its first part
const MAX_README_BYTES = 512 * 1024;
// file things sent with one Have
const BATCH = 100;
// The rules that make a tree's list (choose(), readmeOf(), the keys and
// metadata below): a set's id says which, so a change of them lists every
// repository anew instead of reading an old list as the new one's
const LISTING = 1;

export interface Limits {
  maxFileBytes: number;
  maxFiles: number;
  maxReadBytes: number;
}

export interface SyncOptions extends Limits {
  hosts: readonly string[];
  repos: Repos;
  logger: Pick<Logger, 'log'>;
}

// The set a repository's tree is (connectors-v3.md, section 4): the
// repository at a commit, and all that changes its list or its things'
// metadata — the branch its pages are on, and the limits on its files.
// Two connections of one repository at one commit, alike set up, read the
// same set: the second gets it all with one UseSet.
export const setIdOf = (repo: Repo, head: Head, limits: Limits) =>
  `${keyOf(repo)}@${head.oid}#v${LISTING}` +
  `;branch=${encodeURIComponent(head.branch ?? '')}` +
  `;files=${limits.maxFiles};file=${limits.maxFileBytes}` +
  `;read=${limits.maxReadBytes}`;

// Bytes are named by their blob, on their host (section 2): the same file
// in a fork, or in another commit, is downloaded once
export const blobIdOf = (repo: Repo, oid: string) => `${repo.host}:blob:${oid}`;

export const fileKeyOf = (repo: Repo, path: string) => `${keyOf(repo)}:${path}`;
export const folderKeyOf = (repo: Repo, path: string) =>
  `${keyOf(repo)}:${path}/`;
export const readmeKeyOf = (repo: Repo) => `${keyOf(repo)}#readme`;

// One run of a connection of one repository (README, Git repositories): its
// default branch's files, each under its folders, and its README a text.
//
// The ownership rule (section 4): a set or a blob is named only once this
// run's forge said where the branch is and the commit's tree was received
// from the forge. Every repository is public and read with no credential,
// so a tree another run received is one this run's access gets alike: a
// tree kept (cached()) counts, a commit only announced does not.
//
// A branch where the last run left it, listed alike, is the set the
// connection reads already: the run says nothing changed and ends. Any
// failure leaves the state empty, so the next run names its set again.
export class GitSync {
  constructor(private readonly o: SyncOptions) {}

  async run(run: RunContext) {
    run.state = {};
    let repo: Repo;
    try {
      repo = repoOf(textOf(run.connection.settings.url), this.o.hosts);
    } catch (error) {
      if (!(error instanceof RepoAddressError)) throw error;
      // a forge the operator no longer allows: its things close
      await run.fail('', 'forbidden', {
        message: `not a repository this hub reads: ${error.message}`,
      });
      return;
    }
    const key = keyOf(repo);
    const had = stateOf(run.connection.state)[key];
    await run.scope('', async () => {
      const head = await this.o.repos.head(repo, run.signal);
      if (had && had === setIdOf(repo, head, this.o)) {
        run.facts.unchanged = true;
        run.state = { [key]: had };
        return;
      }
      const checkout =
        (await this.o.repos.cached(repo, head.oid, run.signal)) ??
        (await this.o.repos.clone(repo, run.signal, head.oid));
      try {
        // a clone is of the branch as it is now: past head, if it moved
        const setId = setIdOf(repo, { ...head, oid: checkout.oid }, this.o);
        await run.set('', setId, () =>
          this.list(run, repo, head.branch, checkout),
        );
        run.state = { [key]: setId };
      } finally {
        await checkout.close();
      }
    });
  }

  // the repository, its README, and its files with their folders: nothing
  // of the commit in their metadata, so a file a push left alone is the
  // same thing, with the same bytes
  private async list(
    run: RunContext,
    repo: Repo,
    branch: string | undefined,
    checkout: Checkout,
  ) {
    const top = keyOf(repo);
    // a page on the branch, never at the commit: the address of a file a
    // push left alone stays as it was
    const page = (what: 'blob' | 'tree', path: string) =>
      branch ? pageUrlOf(repo, branch, what, path) : addressOf(repo);
    await run.upsert({
      key: top,
      type: 'repo',
      title: repo.path,
      url: addressOf(repo),
    });

    const readme = readmeOf(checkout.files);
    // one too large to be read as a file isn't opened for its first part
    if (readme && readme.size <= this.o.maxFileBytes)
      // as written: a repository's markdown may hold any HTML, so none is
      // made of it here
      await run.upsert({
        key: readmeKeyOf(repo),
        parent: top,
        type: 'page',
        title: repo.path,
        url: page('blob', readme.path),
        text: await readUpTo(
          checkout.open(readme.path, run.signal),
          MAX_README_BYTES,
        ),
      });

    const { files, skipped } = choose(checkout.files, this.o);
    const left = skipped.kind + skipped.size + skipped.count;
    if (left)
      this.o.logger.log(
        `${top}: ${left} files left out (${skipped.kind} of no use, ${skipped.size} too large, ${skipped.count} past the number or the total)`,
      );

    const folders = new Set<string>();
    // the key of a path's folder, sent (with the folders it is in) first
    const parentOf = async (path: string): Promise<string> => {
      const dir = posix.dirname(path);
      if (dir === '.') return top;
      if (!folders.has(dir)) {
        const parent = await parentOf(dir);
        folders.add(dir);
        await run.upsert({
          key: folderKeyOf(repo, dir),
          parent,
          type: 'folder',
          title: posix.basename(dir),
          url: page('tree', dir),
        });
      }
      return folderKeyOf(repo, dir);
    };

    const paths = new Map<string, string>();
    let batch: RunItem[] = [];
    const send = async () => {
      const sending = batch;
      batch = [];
      await run.contents(sending, async (item) =>
        checkout.open(paths.get(item.key)!, run.signal),
      );
    };
    for (const file of files) {
      const item: RunItem = {
        key: fileKeyOf(repo, file.path),
        parent: await parentOf(file.path),
        type: 'file',
        title: posix.basename(file.path),
        url: page('blob', file.path),
        size: file.size,
        contentId: blobIdOf(repo, file.oid),
      };
      paths.set(item.key, file.path);
      batch.push(item);
      if (batch.length >= BATCH) await send();
    }
    if (batch.length) await send();
  }
}

// a stream's first `max` bytes, as UTF-8
async function readUpTo(stream: AsyncIterable<Buffer>, max: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).subarray(0, max).toString('utf8');
}
