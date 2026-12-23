// What of a repository's tree is read (README, Git repositories): its
// files, but what nobody reads in a course (others' code it depends on,
// builds, lockfiles, binaries), those past a size, and those past a
// number, by path.

export interface TreeFile {
  // from the repository's root, '/' apart
  path: string;
  // the blob's
  oid: string;
  size: number;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'bower_components',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '.vs',
  'ipch',
  '.gradle',
  'dist',
]);

const LOCKFILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'poetry.lock',
  'composer.lock',
  'gemfile.lock',
  'go.sum',
  '.ds_store',
]);

const BINARY =
  /\.(exe|dll|so|dylib|o|a|obj|lib|class|jar|pyc|pyo|bin|wasm|map|ipch|pdb|idb|ilk|ncb|sdf|suo|tlog|pch|iobj|ipdb)$|\.min\.(js|css)$/i;

export interface Chosen {
  files: TreeFile[];
  // how many were left out, and why
  skipped: { kind: number; size: number; count: number };
}

export function choose(
  tree: readonly TreeFile[],
  limits: { maxFileBytes: number; maxFiles: number; maxReadBytes: number },
): Chosen {
  const skipped = { kind: 0, size: 0, count: 0 };
  const files: TreeFile[] = [];
  let total = 0;
  for (const file of [...tree].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const parts = file.path.split('/');
    const name = parts.at(-1)!.toLowerCase();
    if (
      parts.slice(0, -1).some((dir) => SKIP_DIRS.has(dir.toLowerCase())) ||
      LOCKFILES.has(name) ||
      BINARY.test(name)
    )
      skipped.kind++;
    else if (file.size > limits.maxFileBytes) skipped.size++;
    else if (
      files.length >= limits.maxFiles ||
      total + file.size > limits.maxReadBytes
    )
      skipped.count++;
    else {
      files.push(file);
      total += file.size;
    }
  }
  return { files, skipped };
}

// the README at the repository's root, if it has one: README.md first
export function readmeOf(tree: readonly TreeFile[]) {
  const top = tree.filter((f) =>
    /^readme(\.(md|markdown|txt|rst))?$/i.test(f.path),
  );
  return top.find((f) => /\.(md|markdown)$/i.test(f.path)) ?? top[0] ?? null;
}
