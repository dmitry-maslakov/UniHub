import { RecordingHub } from '@app/plugin-sdk/testing';
import { gitSettings } from './git.config.js';
import { GitConnector } from './git.connector.js';
import { FakeForge, oidOf } from './git.fakes.js';
import { fileKeyOf, folderKeyOf, readmeKeyOf, setIdOf } from './git.sync.js';

const LABS = 'https://github.com/ftn/os-labs';
const labs = { host: 'github.com', path: 'ftn/os-labs' };
const LIMITS = { GIT_MAX_FILES: '100', GIT_MAX_FILE_MB: '1' };

let forge: FakeForge;
let hub: RecordingHub;
// each person's one connection
let ids: Record<string, string>;

const connectorOf = (env: Record<string, string> = LIMITS) =>
  new GitConnector(
    gitSettings.parse({ GIT_HOSTS: 'github.com', ...env }),
    forge,
  );

const connect = (user: string, url: string) =>
  (ids[user] = hub.connect({ kind: 'repo', settings: { url } }));

const sync = (id: string, env?: Record<string, string>) =>
  hub.sync(connectorOf(env), id);

const keys = (user: string) => hub.links(ids[user]).map((t) => t.key);

beforeEach(() => {
  forge = new FakeForge();
  hub = new RecordingHub();
  ids = {};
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
    expect(forge.closed).toBe(1);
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
    expect(hub.bytes(ids.a, fileKeyOf(labs, 'lab1/task.pdf'))?.toString()).toBe(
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
    const before = hub.links(ids.a);

    const second = await sync(a);

    expect(forge.clones).toBe(1);
    expect(second.items).toEqual([]);
    expect(second.setsUsed).toEqual([]);
    expect(second.blobs).toEqual([]);
    expect(hub.links(ids.a)).toEqual(before);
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
    expect(hub.bytes(ids.a, fileKeyOf(labs, 'b.md'))?.toString()).toBe('b2');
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

  it("doesn't open a README past a file's limit", async () => {
    forge.push(LABS, 'c1', {
      'README.md': 'a'.repeat(1024 * 1024 + 1),
      'a.c': 'a',
    });
    const a = connect('a', LABS);

    const run = await sync(a);

    expect(run.status).toBe('succeeded');
    expect(forge.opened).toEqual(['a.c']);
    expect(keys('a')).not.toContain(readmeKeyOf(labs));
  });
});
