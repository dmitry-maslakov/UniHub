import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { FakeForge } from './git.fakes.js';
import { ForgeRefusedError, ForgeRepos } from './git.forges.js';

const server = setupServer();
const GH = 'https://api.github.com/repos/ana/os';
const OID = 'c0ffee';
const signal = new AbortController().signal;
const ANA = { host: 'github.com', path: 'ana/os' };

let root: string;
let clones: FakeForge;
let repos: ForgeRepos;

beforeAll(() => server.listen());
afterAll(() => server.close());
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forges-'));
  clones = new FakeForge();
  repos = new ForgeRepos(clones, {
    root,
    userAgent: 'test agent',
    maxFileBytes: 8,
  });
});
afterEach(async () => {
  server.resetHandlers();
  await rm(root, { recursive: true, force: true });
});

function github(truncated = false) {
  let listed = 0;
  server.use(
    http.get(`${GH}/git/commits/${OID}`, () =>
      HttpResponse.json({
        committer: { date: '2026-11-02T10:00:00Z' },
        tree: { sha: 'tree1' },
      }),
    ),
    http.get(`${GH}/git/trees/tree1`, ({ request }) => {
      listed++;
      expect(new URL(request.url).searchParams.get('recursive')).toBe('1');
      return HttpResponse.json({
        truncated,
        tree: [
          { path: 'labs', mode: '040000', type: 'tree', sha: 't' },
          {
            path: 'labs/a b.c',
            mode: '100644',
            type: 'blob',
            sha: 'b1',
            size: 5,
          },
          { path: 'link', mode: '120000', type: 'blob', sha: 'b2', size: 4 },
          { path: 'sub', mode: '160000', type: 'commit', sha: 'b3' },
        ],
      });
    }),
    http.get(
      `https://raw.githubusercontent.com/ana/os/${OID}/labs/a%20b.c`,
      () => new HttpResponse('int x'),
    ),
  );
  return () => listed;
}

describe('ForgeRepos on GitHub', () => {
  it("lists a commit's blobs with their sizes, and reads one by its raw address", async () => {
    github();
    const checkout = await repos.clone(ANA, signal, OID);
    expect(checkout.oid).toBe(OID);
    expect(checkout.date).toEqual(new Date('2026-11-02T10:00:00Z'));
    expect(checkout.files).toEqual([
      { path: 'labs/a b.c', oid: 'b1', size: 5 },
    ]);
    expect(await text(checkout.open('labs/a b.c'))).toBe('int x');
    expect(clones.clones).toBe(0);
  });

  it('keeps the listing: the same commit is read again with no request', async () => {
    const listed = github();
    expect(await repos.cached(ANA, OID)).toBeNull();
    await repos.clone(ANA, signal, OID);
    const again = await repos.cached(ANA, OID);
    expect(again?.files.map((f) => f.path)).toEqual(['labs/a b.c']);
    expect(listed()).toBe(1);
  });

  it('refuses a repository GitHub lists in part', async () => {
    github(true);
    await expect(repos.clone(ANA, signal, OID)).rejects.toThrow(
      ForgeRefusedError,
    );
  });

  it('cuts a file past its limit', async () => {
    github();
    server.use(
      http.get(
        `https://raw.githubusercontent.com/ana/os/${OID}/labs/a%20b.c`,
        () => new HttpResponse('far more than eight bytes'),
      ),
    );
    const checkout = await repos.clone(ANA, signal, OID);
    await expect(text(checkout.open('labs/a b.c'))).rejects.toThrow();
  });

  it("says GitHub's limit is reached", async () => {
    server.use(
      http.get(
        `${GH}/git/commits/${OID}`,
        () =>
          new HttpResponse('', {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0' },
          }),
      ),
    );
    await expect(repos.clone(ANA, signal, OID)).rejects.toThrow(/limit/);
  });
});

describe('ForgeRepos on Codeberg', () => {
  it('reads every page of the tree', async () => {
    const API = 'https://codeberg.org/api/v1/repos/bo/ml';
    server.use(
      http.get(`${API}/git/commits/${OID}`, () =>
        HttpResponse.json({
          commit: {
            committer: { date: '2026-11-03T00:00:00Z' },
            tree: { sha: 'tr' },
          },
        }),
      ),
      http.get(`${API}/git/trees/tr`, ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'));
        return HttpResponse.json({
          total_count: 1001,
          tree:
            page === 1
              ? Array.from({ length: 1000 }, (_, i) => ({
                  path: `f${i}`,
                  mode: '100644',
                  type: 'blob',
                  sha: `s${i}`,
                  size: 1,
                }))
              : [
                  {
                    path: 'last',
                    mode: '100644',
                    type: 'blob',
                    sha: 'z',
                    size: 2,
                  },
                ],
        });
      }),
      http.get(
        `https://codeberg.org/bo/ml/raw/commit/${OID}/last`,
        () => new HttpResponse('ok'),
      ),
    );
    const checkout = await repos.clone(
      { host: 'codeberg.org', path: 'bo/ml' },
      signal,
      OID,
    );
    expect(checkout.files).toHaveLength(1001);
    expect(await text(checkout.open('last'))).toBe('ok');
  });
});

describe('ForgeRepos elsewhere', () => {
  it("leaves GitLab's to the clones", async () => {
    const lab = { host: 'gitlab.com', path: 'g/r' };
    clones.push('https://gitlab.com/g/r', 'abc', { 'a.md': 'x' });
    const checkout = await repos.clone(lab, signal);
    expect(checkout.oid).toBe('abc');
    expect(clones.clones).toBe(1);
  });
});
