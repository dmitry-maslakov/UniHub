import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ContentHash } from '@app/kernel';
import { QueryBus } from '@nestjs/cqrs';
import { VisibleHashesQuery, type LinkScope } from '../../catalog/contracts.js';
import { ListContainedQuery } from '../../processing/contracts.js';
import type {
  CoursePlacement,
  CourseSetting,
} from '../../connections/contracts.js';
import type { AccessScope } from './scope.js';

// The bytes a user's scope reads, by sha256, kept a while per user and
// fingerprint of the scope (AccessScope.fingerprint): a change to who reads
// what is a key of its own, so it counts at once; new bytes in a scope that
// stays the same count once the kept list runs out (the adapter's time)
export abstract class VisibleHashCache {
  abstract get(userId: string, key: string): Promise<readonly string[] | null>;
  abstract put(
    userId: string,
    key: string,
    hashes: readonly string[],
  ): Promise<void>;
}

// What a search may look through, before it ranks anything: null for every
// hash (an admin's reads), else the set of them, none for a scope that
// reads nothing. An admin reads no other user's own connections, yet looks
// through every hash: what the index finds is shown only by the links the
// scope reads (CourseSearch's ListFindingsQuery), so bytes only another
// user's own connection names find nothing. They may take places among the
// hits that the admin's own files would have had, a window cut short;
// listing an admin's hashes would cost a list of nearly all. `rootIds`
// keeps those under these top items alone (the courses a search covers by
// default, README, Course modes), worked out for an admin too, and kept
// under a key of their own.
@Injectable()
export class VisibleHashes {
  constructor(
    private readonly queries: QueryBus,
    private readonly cache: VisibleHashCache,
  ) {}

  async of(
    scope: AccessScope,
    { rootIds }: { rootIds?: readonly string[] } = {},
  ): Promise<ReadonlySet<string> | null> {
    return this.kept(scope, rootIds, '', (links) =>
      this.queries.execute(new VisibleHashesQuery(links, { rootIds })),
    );
  }

  // What a search may find (connectors-v3.md, §4: all by sha256): the bytes
  // the links read, the members with a text of those that are archives, and
  // the links' items' texts; kept as of() keeps its own
  async searchable(
    scope: AccessScope,
    { rootIds }: { rootIds?: readonly string[] } = {},
  ): Promise<ReadonlySet<string> | null> {
    return this.kept(scope, rootIds, ':searchable', (links) =>
      searchableOf(this.queries, links, rootIds),
    );
  }

  // The top items a search covers by default (README, Course modes), kept
  // as the hashes are: under the scope's fingerprint, the user's settings
  // and their placements (a course placed counts in its host's mode), so a
  // mode set, a course placed or a scope changed counts at once, and a top
  // item an admin links to a course, or a new one, once the kept list runs
  // out (the adapter's time). `read` works them out on a miss
  async rootsByDefault(
    scope: AccessScope,
    settings: readonly CourseSetting[],
    placements: readonly CoursePlacement[],
    read: () => Promise<string[]>,
  ): Promise<readonly string[]> {
    const key = `${scope.fingerprint(scope.links())}:roots:${digest(
      settings.map(({ space, key, mode }) => `${space}\0${key}\0${mode}`),
    )}:${digest(placements.map((p) => JSON.stringify(p)))}`;
    const kept = await this.cache.get(scope.userId, key);
    if (kept) return kept;
    const rootIds = await read();
    await this.cache.put(scope.userId, key, rootIds);
    return rootIds;
  }

  private async kept(
    scope: AccessScope,
    rootIds: readonly string[] | undefined,
    suffix: string,
    read: (links: LinkScope) => Promise<string[]>,
  ): Promise<ReadonlySet<string> | null> {
    const links = scope.links();
    if (rootIds && !rootIds.length) return new Set();
    if (links.all && !rootIds) return null;
    if (
      !links.all &&
      !links.connectionIds.length &&
      !links.setIds.length &&
      !links.grantRoots.length
    )
      return new Set();
    const key = `${scope.fingerprint(links)}${rootIds ? `:${digest([...new Set(rootIds)].sort())}` : ''}${suffix}`;
    const kept = await this.cache.get(scope.userId, key);
    if (kept) return new Set(kept);
    const hashes = await read(links);
    await this.cache.put(scope.userId, key, hashes);
    return new Set(hashes);
  }
}

// lines as a part of a cache key
const digest = (lines: readonly string[]) =>
  createHash('sha256').update(lines.join('\n')).digest('base64url');

// the hashes a search finds among the links of a scope, of these top items
// alone if named: their bytes and texts, and the members with a text of the
// bytes that are archives
export async function searchableOf(
  queries: QueryBus,
  links: LinkScope,
  rootIds?: readonly string[],
) {
  const named = await queries.execute(
    new VisibleHashesQuery(links, { texts: true, rootIds }),
  );
  if (!named.length) return named;
  const contained = await queries.execute(
    new ListContainedQuery(named as ContentHash[]),
  );
  return [...new Set([...named, ...contained.map(({ hash }) => hash)])];
}
