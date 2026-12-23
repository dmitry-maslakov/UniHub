import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { Logger } from '@nestjs/common';
import { Errors } from 'isomorphic-git';
import {
  RateLimitedError,
  SourceDownError,
  SourceNotFoundError,
} from '@app/plugin-sdk';
import { FakePack, packAnswer, refsAnswer } from './git.fakes.js';
import { RepoTooLargeError } from './git.process.js';
import { forgeErrorOf, IsoGitRepos } from './git.repos.js';

const repo = { host: 'github.com', path: 'ftn/os-labs' };
const http = (status: number) => new Errors.HttpError(status, '', '');

describe('forgeErrorOf', () => {
  it("says a repository a forge won't show is not there: forges answer 401 for one that isn't public", () => {
    for (const status of [401, 403, 404])
      expect(forgeErrorOf(http(status), repo)).toBeInstanceOf(
        SourceNotFoundError,
      );
  });

  it('says a limit, and any other answer the forge away', () => {
    expect(forgeErrorOf(http(429), repo)).toBeInstanceOf(RateLimitedError);
    expect(forgeErrorOf(http(502), repo)).toBeInstanceOf(SourceDownError);
  });

  it("leaves what isn't the forge's answer as it is", () => {
    const error = new Error('a bug');
    expect(forgeErrorOf(error, repo)).toBe(error);
  });
});

// The real process, with a forge made up inside it: each test starts up to
// four, slow to start on a busy machine
describe('IsoGitRepos', { timeout: 30_000 }, () => {
  const ANA = { host: 'gitlab.com', path: 'ana/os' };
  const MB = 1024 * 1024;
  const signal = new AbortController().signal;
  const file = (oid: Buffer) => ({ mode: '100644', oid });
  const folder = (oid: Buffer) => ({ mode: '40000', oid });
  const varint = (n: number) => {
    const bytes = [n & 127];
    while ((n >>= 7)) {
      bytes[bytes.length - 1] |= 128;
      bytes.push(n & 127);
    }
    return Buffer.from(bytes);
  };

  let dir: string;
  let forge: string;
  let clones: string;
  let pack: FakePack;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'git-'));
    forge = join(dir, 'forge');
    clones = join(dir, 'clones');
    await mkdir(forge);
    pack = new FakePack();
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const repos = (memory: { dataMb?: number; heapMb?: number } = {}) => {
    const fake = new URL('./git.forge.fake.ts', import.meta.url);
    fake.searchParams.set('dir', forge);
    return new IsoGitRepos({
      root: clones,
      userAgent: 'test agent',
      maxRepoBytes: 8 * MB,
      process: { execArgv: ['--import', fake.href], ...memory },
    });
  };
  const push = async (tree: Buffer, bytes?: Buffer) => {
    const oid = pack.commit(tree);
    await writeFile(join(forge, 'refs'), refsAnswer(oid));
    await writeFile(
      join(forge, 'pack'),
      packAnswer(oid, bytes ?? pack.bytes()),
    );
    return oid;
  };
  const child = async () =>
    JSON.parse(await readFile(join(forge, 'process'), 'utf8')) as {
      pid: number;
      env: string[];
    };
  // no process, and no clone kept or half made
  const nothingLeft = async () => {
    const { pid } = await child();
    expect(() => process.kill(pid, 0)).toThrow('ESRCH');
    for (const repo of await readdir(clones))
      expect(await readdir(join(clones, repo))).toEqual([]);
  };

  it("keeps a clone and reads a tree's files off it, symlinks left out, till it's closed", async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://hub');
    const main = pack.object('blob', Buffer.from('int main;'));
    // read in more than one part
    const big = Buffer.alloc(2.5 * MB, 'a line of it\n');
    const oid = await push(
      pack.tree({
        'a.c': file(main),
        labs: folder(pack.tree({ 'b.txt': file(pack.object('blob', big)) })),
        link: { mode: '120000', oid: main },
      }),
    );
    const git = repos();

    await (await git.clone(ANA, signal)).close();
    const checkout = (await git.cached(ANA, oid, signal))!;

    expect(checkout.files.map((f) => [f.path, f.size])).toEqual([
      ['a.c', 9],
      ['labs/b.txt', big.length],
    ]);
    expect(await text(checkout.open('labs/b.txt'))).toBe(big.toString());
    // one left in the middle doesn't hold up the next
    for await (const part of checkout.open('labs/b.txt')) {
      expect(part.length).toBeLessThan(big.length);
      break;
    }
    expect(await text(checkout.open('a.c'))).toBe('int main;');
    const { pid, env } = await child();
    expect(env).not.toContain('DATABASE_URL');
    await checkout.close();
    expect(() => process.kill(pid, 0)).toThrow('ESRCH');
    vi.unstubAllEnvs();
  });

  it('fails a repository that takes more memory than a process has, and leaves nothing of it', async () => {
    const base = pack.add('blob', Buffer.from('x'));
    const size = 2 * MB;
    pack.add(
      'delta',
      Buffer.concat([
        varint(1),
        varint(size),
        // the base's one byte, copied each time
        Buffer.alloc(2 * size, Buffer.of(0x90, 1)),
      ]),
      base,
    );
    await push(pack.tree({}));

    await expect(repos({ heapMb: 64 }).clone(ANA, signal)).rejects.toThrow(
      RepoTooLargeError,
    );
    await nothingLeft();
  });

  it.runIf(process.platform === 'linux')(
    "holds what is outside V8's heap to the limit too",
    async () => {
      await push(
        pack.tree({
          'a.bin': file(pack.object('blob', Buffer.alloc(200 * MB))),
        }),
      );

      await expect(repos({ dataMb: 300 }).clone(ANA, signal)).rejects.toThrow(
        RepoTooLargeError,
      );
      await nothingLeft();
    },
  );

  it('refuses an answer past the limit, and a tree of too many files', async () => {
    await push(pack.tree({}), Buffer.alloc(9 * MB));
    await expect(repos().clone(ANA, signal)).rejects.toThrow('is larger than');

    const main = pack.object('blob', Buffer.from('int main;'));
    const times = <T>(count: number, entry: T) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [i, entry]));
    const labs = pack.tree(times(1000, file(main)));
    await push(pack.tree(times(100, folder(labs))));
    await expect(repos().clone(ANA, signal)).rejects.toThrow(RepoTooLargeError);
    await nothingLeft();
  });

  it('ends a clone at once when its run is aborted', async () => {
    await push(pack.tree({}));
    await rm(join(forge, 'pack'));
    const run = new AbortController();
    const cloning = repos().clone(ANA, run.signal);
    const failed = expect(cloning).rejects.toThrow('the run is over');
    await vi.waitFor(
      () => expect(existsSync(join(forge, 'pack-asked'))).toBe(true),
      {
        timeout: 10_000,
      },
    );

    run.abort(new Error('the run is over'));

    await failed;
    await nothingLeft();
  });

  it('says a forge that sends nothing is away, not the repository too large', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const late = async (asking: Promise<unknown>, file: string, ms: number) => {
      const failed = asking.catch((error: unknown) => error);
      await vi.waitFor(
        () => expect(existsSync(join(forge, `${file}-asked`))).toBe(true),
        { timeout: 10_000 },
      );
      await vi.advanceTimersByTimeAsync(ms);
      return failed;
    };

    const head = await late(repos().head(ANA, signal), 'refs', 30_000);
    expect(head).toEqual(
      new SourceDownError('gitlab.com did not answer in time'),
    );
    await push(pack.tree({}));
    await rm(join(forge, 'pack'));
    const clone = await late(repos().clone(ANA, signal), 'pack', 600_000);
    expect(clone).toEqual(
      new SourceDownError('gitlab.com took too long to send the repository'),
    );
    await nothingLeft();
  });

  it('clones anew what it kept once that can no longer be read', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const oid = await push(pack.tree({}));
    const git = repos();
    await (await git.clone(ANA, signal)).close();
    const [repo] = await readdir(clones);
    const packs = join(clones, repo, oid, '.git/objects/pack');
    for (const name of await readdir(packs))
      await writeFile(join(packs, name), 'damaged');

    expect(await git.cached(ANA, oid, signal)).toBeNull();

    await nothingLeft();
    vi.restoreAllMocks();
  });

  it("says where a branch is, and reaches no address of the hub's own network", async () => {
    const oid = 'a'.repeat(40);
    await writeFile(join(forge, 'refs'), refsAnswer(oid));
    expect(await repos().head(ANA, signal)).toEqual({ oid, branch: 'main' });

    await writeFile(join(forge, 'refs'), refsAnswer('main'));
    await expect(repos().head(ANA, signal)).rejects.toThrow('named no commit');

    await expect(
      repos().head({ host: '127.0.0.1', path: 'ana/os' }, signal),
    ).rejects.toMatchObject({
      kind: 'down',
      cause: { message: expect.stringContaining('is not allowed') },
    });
  });
});
