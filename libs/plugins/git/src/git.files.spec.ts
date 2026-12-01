import { choose, readmeOf, type TreeFile } from './git.files.js';

const file = (path: string, size = 10): TreeFile => ({ path, oid: path, size });
const LIMITS = { maxFileBytes: 100, maxFiles: 3 };

describe('choose', () => {
  it("leaves out others' code, builds, lockfiles and binaries", () => {
    const { files, skipped } = choose(
      [
        file('lab1/main.c'),
        file('node_modules/x/index.js'),
        file('web/Vendor/lib.php'),
        file('package-lock.json'),
        file('out/app.exe'),
        file('site/app.min.js'),
      ],
      LIMITS,
    );
    expect(files.map((f) => f.path)).toEqual(['lab1/main.c']);
    expect(skipped).toEqual({ kind: 5, size: 0, count: 0 });
  });

  it('leaves out those past a size, then those past a number, by path', () => {
    const { files, skipped } = choose(
      [
        file('d.pdf'),
        file('big.pdf', 101),
        file('a.md'),
        file('c.md'),
        file('b.md'),
      ],
      LIMITS,
    );
    expect(files.map((f) => f.path)).toEqual(['a.md', 'b.md', 'c.md']);
    expect(skipped).toEqual({ kind: 0, size: 1, count: 1 });
  });
});

describe('readmeOf', () => {
  it("is the root's README, the markdown one first", () => {
    expect(
      readmeOf([file('docs/README.md'), file('README'), file('Readme.md')])
        ?.path,
    ).toBe('Readme.md');
    expect(readmeOf([file('docs/README.md')])).toBeNull();
  });
});
