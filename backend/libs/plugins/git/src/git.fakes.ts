import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { deflateSync } from 'node:zlib';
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
  closed = 0;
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
      close: async () => {
        this.closed++;
      },
    };
  }
}

const TYPES = { commit: 1, tree: 2, blob: 3, delta: 6 };
const hashOf = (...parts: (Buffer | string)[]) => {
  const hash = createHash('sha1');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

// A pack as a forge sends one, made object by object: each a type, a size
// and the bytes deflated, a delta's base before them
export class FakePack {
  private readonly parts: Buffer[] = [];
  private length = 12;

  // where in the pack it is
  add(type: keyof typeof TYPES, data: Buffer, base?: number) {
    const at = this.length;
    const head = [(TYPES[type] << 4) | (data.length & 15)];
    for (let left = data.length >> 4; left; left >>= 7) {
      head[head.length - 1] |= 128;
      head.push(left & 127);
    }
    if (base !== undefined) {
      const distance = [(at - base) & 127];
      for (let left = (at - base) >> 7; left; left >>= 7)
        distance.unshift(128 | (--left & 127));
      head.push(...distance);
    }
    const part = Buffer.concat([Buffer.from(head), deflateSync(data)]);
    this.parts.push(part);
    this.length += part.length;
    return at;
  }

  // the object's id
  object(type: 'commit' | 'tree' | 'blob', data: Buffer) {
    this.add(type, data);
    return hashOf(`${type} ${data.length}\0`, data);
  }

  tree(entries: Record<string, { mode: string; oid: Buffer }>) {
    return this.object(
      'tree',
      Buffer.concat(
        Object.entries(entries).flatMap(([name, { mode, oid }]) => [
          Buffer.from(`${mode} ${name}\0`),
          oid,
        ]),
      ),
    );
  }

  commit(tree: Buffer) {
    const by = 'Ana <ana@example.edu> 1 +0000';
    return this.object(
      'commit',
      Buffer.from(
        `tree ${tree.toString('hex')}\nauthor ${by}\ncommitter ${by}\n\nlabs\n`,
      ),
    ).toString('hex');
  }

  bytes() {
    const head = Buffer.from('PACK\0\0\0\x02\0\0\0\0', 'latin1');
    head.writeUInt32BE(this.parts.length, 8);
    const body = Buffer.concat([head, ...this.parts]);
    return Buffer.concat([body, hashOf(body)]);
  }
}

const line = (data: Buffer | string) => {
  const size = Buffer.byteLength(data) + 4;
  return Buffer.concat([
    Buffer.from(size.toString(16).padStart(4, '0')),
    Buffer.from(data),
  ]);
};
const FLUSH = Buffer.from('0000');

// what a forge answers a clone: where its branch is, then the pack
export const refsAnswer = (oid: string) =>
  Buffer.concat([
    line('# service=git-upload-pack\n'),
    FLUSH,
    line(
      `${oid} HEAD\0side-band-64k shallow ofs-delta symref=HEAD:refs/heads/main\n`,
    ),
    line(`${oid} refs/heads/main\n`),
    FLUSH,
  ]);

export function packAnswer(oid: string, pack: Buffer) {
  const lines = [line(`shallow ${oid}\n`), FLUSH, line('NAK\n')];
  for (let at = 0; at < pack.length; at += 65_000)
    lines.push(
      line(Buffer.concat([Buffer.of(1), pack.subarray(at, at + 65_000)])),
    );
  return Buffer.concat([...lines, FLUSH]);
}
