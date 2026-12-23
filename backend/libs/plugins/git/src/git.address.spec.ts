import { RepoAddressError, repoOf } from './git.address.js';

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
