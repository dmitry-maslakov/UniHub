import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { SourceDownError, SourceNotFoundError } from '@app/plugin-sdk';
import { addressOf, type Repo } from './git.address.js';
import { Repos, type Checkout } from './git.repos.js';

// a blob's id is its content's, as git's
export const oidOf = (body: string) =>
  createHash('sha1').update(body).digest('hex');

// Made-up repositories for the specs: on a forge, each one's default
// branch at a commit, its files' contents by path; and the clones kept.
export class FakeForge extends Repos {
  // by address: the commit its branch is at, and the tree there
  readonly branches = new Map<
    string,
    { oid: string; branch: string; files: Record<string, string> }
  >();
  readonly kept = new Set<string>();
  clones = 0;
  heads = 0;
  // the files read, by path
  readonly opened: string[] = [];
  failing = new Set<string>();

  push(
    repo: string,
    oid: string,
    files: Record<string, string>,
    branch = 'main',
  ) {
    this.branches.set(repo, { oid, branch, files });
  }

  async head(repo: Repo) {
    this.heads++;
    const { oid, branch } = this.branchOf(repo);
    return { oid, branch };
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
    if (this.failing.has(address))
      throw new SourceDownError('the forge answered 500');
    const branch = this.branches.get(address);
    if (!branch) throw new SourceNotFoundError('no such public repository');
    return branch;
  }

  private checkoutOf(branch: {
    oid: string;
    files: Record<string, string>;
  }): Checkout {
    return {
      oid: branch.oid,
      files: Object.entries(branch.files).map(([path, body]) => ({
        path,
        oid: oidOf(body),
        size: Buffer.byteLength(body),
      })),
      open: (path) => {
        this.opened.push(path);
        return Readable.from([Buffer.from(branch.files[path])]);
      },
    };
  }
}
