// A repository on a forge: its host and its path there (owner/name, or a
// group's nesting on GitLab), lower-case, as forges tell paths apart by
// case alone nowhere. One asked for in any spelling is the same repository.
export interface Repo {
  host: string;
  path: string;
}

// An address the connector doesn't take: its message is said to whoever
// typed it, and quotes none of it
export class RepoAddressError extends Error {}

export const addressOf = ({ host, path }: Repo) => `https://${host}/${path}`;
export const cloneUrlOf = (repo: Repo) => `${addressOf(repo)}.git`;

// What the connector's keys start with (connectors-v3.md, section 2): the
// host and the repository, so a repository of one forge never names
// another's. The connection's identity too: one connection per repository
export const keyOf = ({ host, path }: Repo) => `${host}/${path}`;

const encodePath = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/');

// A file's or a folder's page on the forge, on a branch: never at a commit,
// so a push leaves every page's address as it was. GitHub's, Codeberg's
// (Gitea), and GitLab's for any other
export const pageUrlOf = (
  repo: Repo,
  branch: string,
  what: 'blob' | 'tree',
  path: string,
) => {
  const at =
    repo.host === 'github.com'
      ? what
      : repo.host === 'codeberg.org'
        ? 'src/branch'
        : `-/${what}`;
  return `${addressOf(repo)}/${at}/${encodePath(branch)}/${encodePath(path)}`;
};

// a setting or an answer, as the text of an address: none for anything else
export const textOf = (value: unknown) =>
  typeof value === 'string' ? value : '';

const PAGES = new Set(['tree', 'blob', 'raw', 'commits', 'issues']);

const SEGMENT = /^[a-z0-9_.-]{1,100}$/;

// Where a forge's paths end: GitHub's and Codeberg's repositories are
// owner/name, whatever follows (/tree/main/docs); GitLab's, and any other
// forge's, nest in groups up to its /-/.
const pathOf = (host: string, segments: string[]) => {
  if (host === 'github.com' || host === 'codeberg.org')
    return segments.slice(0, 2);
  // up to /-/, or to a page GitLab still answers without it
  // (/tree/main, /blob/main/x)
  const end = segments.findIndex(
    (s, i) => s === '-' || (i >= 2 && PAGES.has(s)),
  );
  return end === -1 ? segments : segments.slice(0, end);
};

// The repository a user's address names, of one of `hosts`: an https
// address of its page or its clone (.git), any page of it after. Anything
// else is a RepoAddressError, quoting none of it.
export function repoOf(input: string, hosts: readonly string[]): Repo {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new RepoAddressError('not an address');
  }
  if (url.protocol !== 'https:') throw new RepoAddressError('an https address');
  if (url.username || url.password || url.port)
    throw new RepoAddressError('an address with no user, password or port');
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!hosts.includes(host))
    throw new RepoAddressError(`a repository on ${hosts.join(', ')}`);
  let segments: string[];
  try {
    segments = url.pathname
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s).toLowerCase());
  } catch {
    throw new RepoAddressError('not an address');
  }
  const parts = pathOf(host, segments);
  if (parts.length)
    parts[parts.length - 1] = parts.at(-1)!.replace(/\.git$/, '');
  if (
    parts.length < 2 ||
    !parts.every((p) => SEGMENT.test(p) && !/^\.+$/.test(p))
  )
    throw new RepoAddressError('the address of a repository: owner/name');
  return { host, path: parts.join('/') };
}
