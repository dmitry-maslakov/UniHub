import { keyOf, pageUrlOf, RepoAddressError, repoOf } from './git.address.js';

const HOSTS = ['github.com', 'gitlab.com', 'codeberg.org'];

describe('repoOf', () => {
  it('takes a repository in any of its spellings as one', () => {
    for (const address of [
      'https://github.com/FTN/OS-Labs',
      ' https://www.github.com/ftn/os-labs/ ',
      'https://github.com/ftn/os-labs.git',
      'https://github.com/ftn/os-labs/tree/main/lab1?x=1#y',
    ])
      expect(repoOf(address, HOSTS)).toEqual({
        host: 'github.com',
        path: 'ftn/os-labs',
      });
  });

  it("nests GitLab's groups up to its /-/", () => {
    expect(
      repoOf('https://gitlab.com/uns/ftn/math/algebra/-/tree/main', HOSTS),
    ).toEqual({ host: 'gitlab.com', path: 'uns/ftn/math/algebra' });
    expect(
      repoOf('https://gitlab.com/uns/algebra/blob/main/x.md', HOSTS),
    ).toEqual({ host: 'gitlab.com', path: 'uns/algebra' });
  });

  it('refuses any other address, quoting none of it', () => {
    for (const address of [
      'not an address',
      'http://github.com/ftn/os-labs',
      'https://user:secret@github.com/ftn/os-labs',
      'https://github.com:8443/ftn/os-labs',
      'https://evil.example/ftn/os-labs',
      'https://github.com/ftn',
      'https://github.com/ftn/..',
      'https://github.com/ftn/a%20b',
    ]) {
      const error = (() => {
        try {
          repoOf(address, HOSTS);
        } catch (e) {
          return e;
        }
      })();
      expect(error).toBeInstanceOf(RepoAddressError);
      expect((error as Error).message).not.toContain('secret');
      expect((error as Error).message).not.toContain('evil');
    }
  });
});

describe('keyOf', () => {
  it('is the host and the path, the same for every spelling', () => {
    expect(keyOf(repoOf('https://Codeberg.org/Ana/Notes.git', HOSTS))).toBe(
      'codeberg.org/ana/notes',
    );
  });
});

describe('pageUrlOf', () => {
  it("is a file's or a folder's page on the branch, on each forge, its path encoded", () => {
    const at = (host: string, what: 'blob' | 'tree') =>
      pageUrlOf({ host, path: 'a/b' }, 'main', what, 'docs/Lab 1.pdf');
    expect(at('github.com', 'blob')).toBe(
      'https://github.com/a/b/blob/main/docs/Lab%201.pdf',
    );
    expect(at('github.com', 'tree')).toBe(
      'https://github.com/a/b/tree/main/docs/Lab%201.pdf',
    );
    expect(at('codeberg.org', 'blob')).toBe(
      'https://codeberg.org/a/b/src/branch/main/docs/Lab%201.pdf',
    );
    expect(at('gitlab.com', 'tree')).toBe(
      'https://gitlab.com/a/b/-/tree/main/docs/Lab%201.pdf',
    );
  });
});
