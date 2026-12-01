import { InvalidAddressError, type RequestedCourse } from '@app/plugin-sdk';

// A repository on a forge: its host and its path there (owner/name, or a
// group's nesting on GitLab), lower-case, as forges tell paths apart by
// case alone nowhere. Its address is its id: one asked for in any
// spelling is the same course.
export interface Repo {
  host: string;
  path: string;
}

export const addressOf = ({ host, path }: Repo) => `https://${host}/${path}`;
export const cloneUrlOf = (repo: Repo) => `${addressOf(repo)}.git`;

// a file's page on the forge, at a commit: GitHub's, Codeberg's (Gitea),
// and GitLab's for any other
export const blobUrlOf = (repo: Repo, oid: string, file: string) => {
  const path = file.split('/').map(encodeURIComponent).join('/');
  const at =
    repo.host === 'github.com'
      ? 'blob'
      : repo.host === 'codeberg.org'
        ? 'src/commit'
        : '-/blob';
  return `${addressOf(repo)}/${at}/${oid}/${path}`;
};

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
// else is an InvalidAddressError, quoting none of it.
export function repoOf(input: string, hosts: readonly string[]): Repo {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new InvalidAddressError('not an address');
  }
  if (url.protocol !== 'https:')
    throw new InvalidAddressError('an https address');
  if (url.username || url.password || url.port)
    throw new InvalidAddressError('an address with no user, password or port');
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!hosts.includes(host))
    throw new InvalidAddressError(`a repository on ${hosts.join(', ')}`);
  const segments = url.pathname
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponent(s).toLowerCase());
  const parts = pathOf(host, segments);
  if (parts.length)
    parts[parts.length - 1] = parts.at(-1)!.replace(/\.git$/, '');
  if (
    parts.length < 2 ||
    !parts.every((p) => SEGMENT.test(p) && !/^\.+$/.test(p))
  )
    throw new InvalidAddressError('the address of a repository: owner/name');
  return { host, path: parts.join('/') };
}

// what a user's request is (TakesRequests), the repository's own address
// its id
export function requestOf(
  input: string,
  hosts: readonly string[],
): RequestedCourse {
  const repo = repoOf(input, hosts);
  const address = addressOf(repo);
  return { externalId: address, name: repo.path, url: address };
}
