import { posix } from 'node:path';
import type { Logger } from '@nestjs/common';
import { marked } from 'marked';
import {
  InvalidRecordError,
  type CoursePass,
  type FileRecord,
  type PortalIngest,
} from '@app/plugin-sdk';
import { blobUrlOf, repoOf, type Repo } from './git.address.js';
import { choose, readmeOf, type TreeFile } from './git.files.js';
import type { Checkout, Repos } from './git.repos.js';
import { stateOf, type RepoState, type State } from './git.state.js';

// a README past this is a post of its first part
const MAX_README_BYTES = 512 * 1024;

export interface SyncOptions {
  // the repositories the account asked for, by their addresses
  requested: readonly string[];
  hosts: readonly string[];
  maxFileBytes: number;
  maxFiles: number;
  ingest: PortalIngest;
  repos: Repos;
  logger: Pick<Logger, 'log' | 'warn'>;
  signal: AbortSignal;
}

interface Passed {
  id: string;
  repo: Repo;
  pass: CoursePass;
  checkout: Checkout;
  // the files the hub asked for, by path
  fetch: TreeFile[];
}

// One run of a requester's account (README, Git repositories): the
// repositories it asked for are its courses, each one's default branch a
// pass of its files (folders as paths) and its README a post. A repository
// whose branch hasn't moved since, and whose files the hub had, is left as
// it is: no clone. One that can't be read this run keeps what its view
// had.
export class GitSync {
  private state!: State;

  constructor(private readonly o: SyncOptions) {}

  async run() {
    this.state = stateOf(await this.o.ingest.state());
    const repos = new Map<string, Repo>();
    for (const id of this.o.requested) {
      // the hub keeps what the connector made of an address: its own
      try {
        repos.set(id, repoOf(id, this.o.hosts));
      } catch {
        this.o.logger.warn(`${id}: no repository of the forges read`);
      }
    }
    const { refused } = await this.o.ingest.courses(
      [...repos].map(([id, repo]) => ({
        externalId: id,
        name: repo.path,
        url: id,
      })),
    );
    for (const { externalId, error } of refused) {
      this.o.logger.warn(`${externalId}: ${error.message}`);
      repos.delete(externalId);
    }
    // what the account no longer asks for is no longer in its view
    for (const id of Object.keys(this.state.repos))
      if (!repos.has(id)) delete this.state.repos[id];
    await this.save();

    const passed: Passed[] = [];
    for (const [id, repo] of repos) {
      this.o.signal.throwIfAborted();
      try {
        const done = await this.read(id, repo);
        if (done) passed.push(done);
      } catch (error) {
        if (this.o.signal.aborted) throw error;
        this.o.logger.warn(`${id}: ${(error as Error).message}`);
      }
    }
    for (const done of passed) await this.download(done);
  }

  // Its pass, if its branch moved or the hub still lacks some of its files;
  // null when its view is as it should be.
  private async read(id: string, repo: Repo): Promise<Passed | null> {
    const had = this.state.repos[id];
    const head = await this.o.repos.head(repo, this.o.signal);
    if (had?.head === head && had.done) return null;
    const checkout =
      (await this.o.repos.cached(repo, head)) ??
      (await this.o.repos.clone(repo, this.o.signal));
    const { files, skipped } = choose(checkout.files, this.o);
    const left = skipped.kind + skipped.size + skipped.count;
    if (left)
      this.o.logger.log(
        `${id}: ${left} files left out (${skipped.kind} of no use, ${skipped.size} too large, ${skipped.count} past the number)`,
      );

    const pass = await this.o.ingest.pass(id);
    const readme = readmeOf(checkout.files);
    if (readme)
      await this.skipRefused(id, () =>
        this.readme(id, repo, pass, checkout, readme),
      );

    const now: RepoState['files'] = {};
    const fetch: TreeFile[] = [];
    for (const file of files) {
      const before = had?.files[file.path];
      const at = before?.o === file.oid ? before.at : checkout.date.getTime();
      await this.skipRefused(id, async () => {
        const sent = await pass.file(
          this.recordOf(id, repo, checkout, file, at),
        );
        if (sent.fetch) fetch.push(file);
        now[file.path] = { o: file.oid, s: file.size, at };
      });
    }
    const gone = Object.keys(had?.files ?? {})
      .filter((path) => !(path in now))
      .map((path) => fileId(id, path));
    const items =
      had?.readme && had.readme !== readme?.path ? [readmeId(id)] : [];
    await pass.end({ files: gone, items });
    this.state.repos[id] = {
      head: checkout.oid,
      files: now,
      readme: readme?.path ?? null,
      done: !fetch.length,
    };
    await this.save();
    return { id, repo, pass, checkout, fetch };
  }

  // the README, as the post the course page shows first
  private async readme(
    id: string,
    repo: Repo,
    pass: CoursePass,
    checkout: Checkout,
    file: TreeFile,
  ) {
    const text = await readUpTo(checkout.open(file.path), MAX_README_BYTES);
    const body = /\.(md|markdown)$/i.test(file.path)
      ? await marked.parse(text, { async: true })
      : `<pre>${escape(text)}</pre>`;
    await pass.item({
      externalId: readmeId(id),
      course: id,
      kind: 'page',
      title: repo.path,
      url: blobUrlOf(repo, checkout.oid, file.path),
      publishedAt: checkout.date,
      raw: { body },
    });
  }

  private recordOf(
    id: string,
    repo: Repo,
    checkout: Checkout,
    file: TreeFile,
    at: number,
  ): FileRecord {
    const dir = posix.dirname(file.path);
    return {
      externalId: fileId(id, file.path),
      course: id,
      name: posix.basename(file.path),
      ...(dir !== '.' && { path: dir }),
      url: blobUrlOf(repo, checkout.oid, file.path),
      size: file.size,
      updatedAt: new Date(at),
    };
  }

  // once every pass has ended, the files the hub asked for: the
  // repository's run is done once they're through
  private async download({ id, pass, checkout, fetch }: Passed) {
    if (!fetch.length) return;
    for (const file of fetch) {
      this.o.signal.throwIfAborted();
      await this.skipRefused(id, () =>
        pass.content(fileId(id, file.path), checkout.open(file.path)),
      );
    }
    this.state.repos[id].done = true;
    await this.save();
  }

  // a record the hub refuses is left out, said once, the rest goes on
  private async skipRefused(id: string, send: () => Promise<unknown>) {
    try {
      await send();
    } catch (error) {
      if (!(error instanceof InvalidRecordError)) throw error;
      this.o.logger.warn(`${id}: ${error.message}`);
    }
  }

  private save() {
    return this.o.ingest.saveState(this.state);
  }
}

export const fileId = (repo: string, path: string) => `${repo}#${path}`;
export const readmeId = (repo: string) => `${repo}#README`;

const escape = (text: string) =>
  text.replace(
    /[&<>]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!,
  );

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
