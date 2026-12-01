import { InvalidAddressError } from '@app/plugin-sdk';
import { blobUrlOf, repoOf, requestOf } from './git.address.js';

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
      expect(error).toBeInstanceOf(InvalidAddressError);
      expect((error as Error).message).not.toContain('secret');
      expect((error as Error).message).not.toContain('evil');
    }
  });
});

describe('requestOf', () => {
  it("is the repository's own address, its name its path", () => {
    expect(requestOf('https://Codeberg.org/Ana/Notes.git', HOSTS)).toEqual({
      externalId: 'https://codeberg.org/ana/notes',
      name: 'ana/notes',
      url: 'https://codeberg.org/ana/notes',
    });
  });
});

describe('blobUrlOf', () => {
  it("is the file's page on each forge, its path encoded", () => {
    const at = (host: string) =>
      blobUrlOf({ host, path: 'a/b' }, 'c0ffee', 'docs/Lab 1.pdf');
    expect(at('github.com')).toBe(
      'https://github.com/a/b/blob/c0ffee/docs/Lab%201.pdf',
    );
    expect(at('codeberg.org')).toBe(
      'https://codeberg.org/a/b/src/commit/c0ffee/docs/Lab%201.pdf',
    );
    expect(at('gitlab.com')).toBe(
      'https://gitlab.com/a/b/-/blob/c0ffee/docs/Lab%201.pdf',
    );
  });
});
