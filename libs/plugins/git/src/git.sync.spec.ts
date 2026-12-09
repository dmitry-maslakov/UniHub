import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { FakeHub } from '@app/plugin-sdk/testing';
import { gitSettings } from './git.config.js';
import { GitConnector } from './git.connector.js';
import { FakeForge, oidOf } from './git.fakes.js';
import { ForgeRepos } from './git.forges.js';
import { fileKeyOf, folderKeyOf, readmeKeyOf, setIdOf } from './git.sync.js';

const LABS = 'https://github.com/ftn/os-labs';
const FORK = 'https://github.com/ana/os-labs';
const labs = { host: 'github.com', path: 'ftn/os-labs' };
const fork = { host: 'github.com', path: 'ana/os-labs' };
const LIMITS = { GIT_MAX_FILES: '100', GIT_MAX_FILE_MB: '1' };

let forge: FakeForge;
let hub: FakeHub;

const connectorOf = (env: Record<string, string> = LIMITS) =>
  new GitConnector(
    gitSettings.parse({ GIT_HOSTS: 'github.com', ...env }),
    forge,
  );

const connect = (user: string, url: string) =>
  hub.connect({
    connector: 'git',
    owner: { user },
    kind: 'repo',
    settings: { url },
  });

const sync = (id: string, env?: Record<string, string>) =>
  hub.sync(connectorOf(env), id);

const keys = (user: string) =>
  hub
    .view(user)
    .map((t) => t.key)
    .sort();

beforeEach(() => {
  forge = new FakeForge();
  hub = new FakeHub().connector('git', { topType: 'repo' }).user('a').user('b');
});

describe('GitSync', () => {
  it('lists a repository as a set: its README a text, its files under their folders, pages on the branch, bytes by blob', async () => {
    forge.push(LABS, 'c1', {
      'README.md': '# OS labs',
      'lab1/task.pdf': 'pdf-1',
      'lab1/src/main.c': 'int main(){}',
      'node_modules/x/index.js': 'nope',
    });
    const a = connect('a', LABS);

    const run = await sync(a);

    expect(run.status).toBe('succeeded');
    expect(run.setsUsed).toEqual([
      {
        scope: '',
        setId: setIdOf(
          labs,
          { oid: 'c1', branch: 'main' },
          { maxFiles: 100, maxFileBytes: 1024 * 1024, maxReadBytes: 1024 ** 3 },
        ),
      },
    ]);
    expect(keys('a')).toEqual(
      [
        'github.com/ftn/os-labs',
        'github.com/ftn/os-labs#readme',
        'github.com/ftn/os-labs:README.md',
        'github.com/ftn/os-labs:lab1/',
        'github.com/ftn/os-labs:lab1/src/',
        'github.com/ftn/os-labs:lab1/src/main.c',
        'github.com/ftn/os-labs:lab1/task.pdf',
      ].sort(),
    );
    const sent = new Map(run.items.map((i) => [i.key, i]));
    expect(sent.get(fileKeyOf(labs, 'lab1/src/main.c'))).toEqual({
      key: fileKeyOf(labs, 'lab1/src/main.c'),
      parent: folderKeyOf(labs, 'lab1/src'),
      type: 'file',
      title: 'main.c',
      url: `${LABS}/blob/main/lab1/src/main.c`,
      size: 12,
      contentId: `github.com:blob:${oidOf('int main(){}')}`,
    });
    expect(sent.get(folderKeyOf(labs, 'lab1/src'))).toMatchObject({
      parent: folderKeyOf(labs, 'lab1'),
      type: 'folder',
      title: 'src',
      url: `${LABS}/tree/main/lab1/src`,
    });
    expect(sent.get(readmeKeyOf(labs))).toMatchObject({
      parent: 'github.com/ftn/os-labs',
      type: 'page',
      text: '# OS labs',
    });
    expect(hub.bytes('a', fileKeyOf(labs, 'lab1/task.pdf'))?.toString()).toBe(
      'pdf-1',
    );
    expect(hub.connection(a).state).toEqual({
      'github.com/ftn/os-labs': run.setsUsed[0].setId,
    });
  });

  it("says nothing changed when the branch hasn't moved: no listing, no set, no bytes", async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const a = connect('a', LABS);
    await sync(a);
    const before = hub.view('a');

    const second = await sync(a);

    expect(forge.clones).toBe(1);
    expect(second.items).toEqual([]);
    expect(second.setsUsed).toEqual([]);
    expect(second.blobs).toEqual([]);
    expect(hub.view('a')).toEqual(before);
  });

  it('sends on a push only the blobs it changed, the others the same things with the same pages', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a', 'b.md': 'b', 'c.md': 'c' });
    const a = connect('a', LABS);
    const first = await sync(a);
    forge.push(LABS, 'c2', { 'a.md': 'a', 'b.md': 'b2', 'c.md': 'c' });

    const second = await sync(a);

    expect(second.blobs.map((b) => b.contentId)).toEqual([
      `github.com:blob:${oidOf('b2')}`,
    ]);
    const item = (run: typeof first) =>
      run.items.find((i) => i.key === fileKeyOf(labs, 'a.md'));
    expect(item(second)).toEqual(item(first));
    expect(hub.bytes('a', fileKeyOf(labs, 'b.md'))?.toString()).toBe('b2');
  });

  it('drops what a force-push took away', async () => {
    forge.push(LABS, 'c1', { 'README.md': '# a', 'x/a.md': 'a', 'b.md': 'b' });
    const a = connect('a', LABS);
    await sync(a);
    forge.push(LABS, 'other', { 'b.md': 'b' });

    await sync(a);

    expect(keys('a')).toEqual([
      'github.com/ftn/os-labs',
      'github.com/ftn/os-labs:b.md',
    ]);
  });

  it('gives a second person the set the first one listed: no listing, no download', async () => {
    forge.push(LABS, 'c1', { 'README.md': '# a', 'x/a.md': 'a' });
    await sync(connect('a', LABS));
    forge.opened.length = 0;

    const second = await sync(connect('b', LABS));

    expect(second.items).toEqual([]);
    expect(second.blobs).toEqual([]);
    expect(forge.opened).toEqual([]);
    expect(hub.view('b').map((t) => [t.key, t.hash])).toEqual(
      hub.view('a').map((t) => [t.key, t.hash]),
    );
  });

  it("downloads none of a fork's blobs the repository's own run sent", async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a', 'b.md': 'b' });
    forge.push(FORK, 'f1', { 'a.md': 'a', 'b.md': 'b', 'mine.md': 'mine' });
    await sync(connect('a', LABS));

    const forked = await sync(connect('b', FORK));

    expect(forked.blobs.map((b) => b.contentId)).toEqual([
      `github.com:blob:${oidOf('mine')}`,
    ]);
    expect(hub.bytes('b', fileKeyOf(fork, 'a.md'))?.toString()).toBe('a');
  });

  it('lists anew when a limit changes the list', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a', 'b.md': 'b' });
    const a = connect('a', LABS);
    await sync(a, { GIT_MAX_FILES: '1' });
    expect(keys('a')).toEqual([
      'github.com/ftn/os-labs',
      'github.com/ftn/os-labs:a.md',
    ]);

    await sync(a, { GIT_MAX_FILES: '2' });

    expect(keys('a')).toContain(fileKeyOf(labs, 'b.md'));
  });

  it('names the commit it received, past the one the branch was said at', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const head = forge.head.bind(forge);
    // the branch moves between the question and the clone
    forge.head = async (repo) => {
      const said = await head(repo);
      forge.push(LABS, 'c2', { 'a.md': 'a2' });
      return said;
    };
    const run = await sync(connect('a', LABS));
    expect(run.setsUsed[0].setId).toContain('@c2#');
    expect(hub.bytes('a', fileKeyOf(labs, 'a.md'))?.toString()).toBe('a2');
  });

  it('keeps what it had and names nothing while the forge is away, and lists again after', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const a = connect('a', LABS);
    await sync(a);
    forge.failing.add(LABS);

    const broken = await sync(a);

    expect(broken.fails).toMatchObject([{ scope: '', kind: 'down' }]);
    expect(broken.setsUsed).toEqual([]);
    expect(keys('a')).toContain(fileKeyOf(labs, 'a.md'));
    expect(hub.connection(a).state).toEqual({});
    forge.failing.clear();
    const again = await sync(a);
    expect(again.setsUsed).toHaveLength(1);
    expect(again.blobs).toEqual([]);
  });

  it("keeps what it had when GitHub's API doesn't find a commit the branch was just said at", async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const a = connect('a', LABS);
    await sync(a);
    forge.push(LABS, 'c2', { 'a.md': 'a2' });
    const server = setupServer(
      http.get(
        'https://api.github.com/repos/ftn/os-labs/git/commits/c2',
        () => new HttpResponse('', { status: 404 }),
      ),
    );
    server.listen();
    const root = await mkdtemp(join(tmpdir(), 'sync-'));
    try {
      const repos = new ForgeRepos(forge, {
        root,
        userAgent: 'test agent',
        maxFileBytes: 1024,
      });
      const run = await hub.sync(
        new GitConnector(
          gitSettings.parse({ GIT_HOSTS: 'github.com', ...LIMITS }),
          repos,
        ),
        a,
      );

      expect(run.fails).toMatchObject([{ scope: '', kind: 'down' }]);
      expect(keys('a')).toContain(fileKeyOf(labs, 'a.md'));
      expect(hub.bytes('a', fileKeyOf(labs, 'a.md'))?.toString()).toBe('a');
    } finally {
      server.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('closes a repository that is gone or no longer public', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const a = connect('a', LABS);
    await sync(a);
    forge.branches.delete(LABS);

    const gone = await sync(a);

    expect(gone.fails).toMatchObject([{ scope: '', kind: 'not_found' }]);
    expect(keys('a')).toEqual([]);
  });

  it('closes a repository of a forge the hub no longer reads', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    const a = connect('a', LABS);
    await sync(a);

    const run = await sync(a, { GIT_HOSTS: 'codeberg.org' });

    expect(run.fails).toMatchObject([{ scope: '', kind: 'forbidden' }]);
    expect(keys('a')).toEqual([]);
    expect(forge.heads).toBe(1);
  });
});
