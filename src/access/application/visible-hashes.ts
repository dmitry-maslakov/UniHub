import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { VisibleHashesQuery } from '../../catalog/contracts.js';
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
// reads nothing. `byDefault` for a search that names no scope of its own:
// the user's own connections, those subscribed to and their grants.
@Injectable()
export class VisibleHashes {
  constructor(
    private readonly queries: QueryBus,
    private readonly cache: VisibleHashCache,
  ) {}

  async of(
    scope: AccessScope,
    { byDefault = false } = {},
  ): Promise<ReadonlySet<string> | null> {
    const links = byDefault ? scope.searchedByDefault() : scope.links();
    if (links.all) return null;
    if (
      !links.connectionIds.length &&
      !links.setIds.length &&
      !links.grantRoots.length
    )
      return new Set();
    const key = scope.fingerprint(links);
    const kept = await this.cache.get(scope.userId, key);
    if (kept) return new Set(kept);
    const hashes = await this.queries.execute(new VisibleHashesQuery(links));
    await this.cache.put(scope.userId, key, hashes);
    return new Set(hashes);
  }
}
