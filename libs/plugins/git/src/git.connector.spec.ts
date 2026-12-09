import { describe as describeConnector } from '@app/plugin-sdk';
import { connectorContract } from '@app/plugin-sdk/testing';
import { gitSettings } from './git.config.js';
import { GitConnector } from './git.connector.js';
import { FakeForge } from './git.fakes.js';

const LABS = 'https://github.com/ftn/os-labs';
const NOTES = 'https://github.com/ana/notes';
const signal = new AbortController().signal;

const forge = new FakeForge();
const connector = () =>
  new GitConnector(gitSettings.parse({ GIT_HOSTS: 'github.com' }), forge);

const ask = (url: unknown) =>
  connector().configure(
    { kind: 'repo', step: '', answers: { url }, owner: 'user' },
    signal,
  );

const initial = () => {
  forge.branches.clear();
  forge.failing.clear();
  forge.push(LABS, 'c1', {
    'README.md': '# labs',
    'lab1/task.pdf': 'pdf',
    'lab1/src/main.c': 'int main(){}',
  });
  forge.push(NOTES, 'n1', { 'notes.md': 'hi' });
};
initial();

describe('GitConnector', () => {
  beforeEach(initial);

  it('describes one connection a repository, of a person or a group, its top a repository', () => {
    const manifest = describeConnector(connector());
    expect(manifest.connector).toBe('git');
    expect(manifest.topType).toBe('repo');
    expect(manifest.kinds.map((k) => [k.id, k.multiple])).toEqual([
      ['repo', true],
    ]);
  });

  it("takes a repository's address in any spelling as its own, one connection per repository", async () => {
    expect(await ask(' https://www.GitHub.com/FTN/OS-Labs/tree/main ')).toEqual(
      {
        done: {
          settings: { url: LABS },
          secrets: {},
          label: 'ftn/os-labs',
          identity: 'github.com/ftn/os-labs',
        },
      },
    );
  });

  it('refuses an address of no forge it reads, and a repository that is not there', async () => {
    expect(await ask('https://evil.example/a/b')).toEqual({
      error: 'The address should be a repository on github.com.',
    });
    expect(await ask(undefined)).toEqual({
      error: 'The address should be not an address.',
    });
    expect(await ask('https://github.com/ftn/none')).toEqual({
      error:
        'https://github.com/ftn/none did not answer as a public repository.',
    });
  });
});

connectorContract('the git connector', connector, {
  a: { kind: 'repo', settings: { url: LABS } },
  b: { kind: 'repo', settings: { url: NOTES } },
  onlyA: ['github.com/ftn/os-labs', 'github.com/ftn/os-labs:lab1/task.pdf'],
  onlyB: ['github.com/ana/notes:notes.md'],
  break: () => forge.failing.add(LABS),
  restore: () => forge.failing.clear(),
  remove() {
    forge.push(LABS, 'c2', { 'README.md': '# labs', 'lab1/task.pdf': 'pdf' });
    return 'github.com/ftn/os-labs:lab1/src/';
  },
  reset: initial,
});
