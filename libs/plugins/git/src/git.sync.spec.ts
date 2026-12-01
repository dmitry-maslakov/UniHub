import { FakeForge, RecordingIngest } from './git.fakes.js';
import { GitSync, fileId, readmeId } from './git.sync.js';

const HOSTS = ['github.com'];
const LABS = 'https://github.com/ftn/os-labs';
const NOTES = 'https://github.com/ana/notes';

let forge: FakeForge;
let ingest: RecordingIngest;
const warned: string[] = [];

const run = (
  requested: string[],
  limits: { maxFileBytes: number; maxFiles: number; maxReadBytes?: number } = {
    maxFileBytes: 1000,
    maxFiles: 100,
  },
) =>
  new GitSync({
    requested,
    hosts: HOSTS,
    maxReadBytes: Infinity,
    ...limits,
    ingest,
    repos: forge,
    logger: { log: () => {}, warn: (m: string) => warned.push(m) },
    signal: new AbortController().signal,
  }).run();

beforeEach(() => {
  forge = new FakeForge();
  ingest = new RecordingIngest();
  warned.length = 0;
});

describe('GitSync', () => {
  it('sends each repository asked for as a course: its files with their folders, its README as a post, contents once every pass ended', async () => {
    forge.push(LABS, 'c1', {
      'README.md': '# OS labs\n\nRead *this* first.',
      'lab1/task.pdf': 'pdf-1',
      'lab1/src/main.c': 'int main(){}',
      'node_modules/x/index.js': 'nope',
    });
    forge.push(NOTES, 'n1', { 'notes.md': 'hi' });

    await run([LABS, NOTES]);

    expect(ingest.catalog).toEqual([
      { externalId: LABS, name: 'ftn/os-labs', url: LABS },
      { externalId: NOTES, name: 'ana/notes', url: NOTES },
    ]);
    expect(ingest.files.get(fileId(LABS, 'lab1/src/main.c'))).toMatchObject({
      course: LABS,
      name: 'main.c',
      path: 'lab1/src',
      url: `${LABS}/blob/c1/lab1/src/main.c`,
      size: 12,
      updatedAt: new Date(Date.UTC(2026, 10, 1)),
    });
    expect(ingest.files.get(fileId(LABS, 'README.md'))).not.toHaveProperty(
      'path',
    );
    expect(ingest.files.has(fileId(LABS, 'node_modules/x/index.js'))).toBe(
      false,
    );
    expect(ingest.items.get(readmeId(LABS))).toMatchObject({
      course: LABS,
      kind: 'page',
      title: 'ftn/os-labs',
      raw: { text: '# OS labs\n\nRead *this* first.' },
    });
    expect(ingest.log.indexOf(`end ${NOTES}`)).toBeLessThan(
      ingest.log.findIndex((l) => l.startsWith('content')),
    );
    expect(ingest.contents.get(fileId(LABS, 'lab1/task.pdf'))?.body).toBe(
      'pdf-1',
    );
  });

  it("leaves a repository whose branch hasn't moved as it is, with no clone", async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    await run([LABS]);
    const passes = ingest.log.length;

    await run([LABS]);

    expect(forge.clones).toBe(1);
    expect(ingest.log).toHaveLength(passes);
  });

  it('keeps an unchanged file at its date when the branch moves, and drops what went', async () => {
    forge.push(LABS, 'c1', { 'README.md': '# a', 'a.md': 'a', 'b.md': 'b' }, 1);
    await run([LABS]);
    forge.push(LABS, 'c2', { 'a.md': 'a', 'b.md': 'b2' }, 5);

    await run([LABS]);

    expect(ingest.files.get(fileId(LABS, 'a.md'))?.updatedAt).toEqual(
      new Date(Date.UTC(2026, 10, 1)),
    );
    expect(ingest.files.get(fileId(LABS, 'b.md'))?.updatedAt).toEqual(
      new Date(Date.UTC(2026, 10, 5)),
    );
    expect(ingest.contents.get(fileId(LABS, 'b.md'))?.body).toBe('b2');
    expect(ingest.files.has(fileId(LABS, 'README.md'))).toBe(false);
    expect(ingest.items.has(readmeId(LABS))).toBe(false);
  });

  it("shares another account's clone of the same commit", async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    await run([LABS]);
    ingest = new RecordingIngest();

    await run([LABS]);

    expect(forge.clones).toBe(1);
    expect(ingest.contents.get(fileId(LABS, 'a.md'))?.body).toBe('a');
  });

  it('goes on past a repository the forge fails on, which keeps what it had', async () => {
    forge.push(LABS, 'c1', { 'a.md': 'a' });
    forge.push(NOTES, 'n1', { 'n.md': 'n' });
    await run([LABS, NOTES]);
    forge.failing.add(LABS);
    forge.push(NOTES, 'n2', { 'n.md': 'n2' });

    await run([LABS, NOTES]);

    expect(warned).toEqual([`${LABS}: the forge answered 500`]);
    expect(ingest.files.has(fileId(LABS, 'a.md'))).toBe(true);
    expect(ingest.contents.get(fileId(NOTES, 'n.md'))?.body).toBe('n2');
  });

  it('forgets a repository no longer asked for, and leaves out files past the limits', async () => {
    forge.push(LABS, 'c1', {
      'a.md': 'a',
      'b.md': 'b',
      'big.pdf': 'x'.repeat(50),
    });
    forge.push(NOTES, 'n1', { 'n.md': 'n' });
    await run([LABS, NOTES], { maxFileBytes: 10, maxFiles: 1 });

    expect([...ingest.files.keys()]).toEqual([
      fileId(LABS, 'a.md'),
      fileId(NOTES, 'n.md'),
    ]);
    await run([NOTES]);
    expect(Object.keys((ingest.saved as { repos: object }).repos)).toEqual([
      NOTES,
    ]);
  });
});
