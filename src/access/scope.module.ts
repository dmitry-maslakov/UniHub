import { Module } from '@nestjs/common';
import { Readable } from './application/readable.js';
import {
  AccessScopes,
  OwnedConnections,
  UserGroups,
} from './application/scope.js';
import {
  VisibleHashCache,
  VisibleHashes,
} from './application/visible-hashes.js';
import { IdentityUserGroups } from './infrastructure/identity-user-groups.js';
import { PrismaOwnedConnections } from './infrastructure/prisma-scope-owners.js';
import { RedisVisibleHashCache } from './infrastructure/redis-visible-hashes.js';

// Who reads what (AccessScopes), what they read through it (Readable) and
// the bytes they read (VisibleHashes), for access's reads and for its
// search, which is a module of its own
@Module({
  providers: [
    AccessScopes,
    Readable,
    VisibleHashes,
    { provide: UserGroups, useClass: IdentityUserGroups },
    { provide: OwnedConnections, useClass: PrismaOwnedConnections },
    { provide: VisibleHashCache, useClass: RedisVisibleHashCache },
  ],
  exports: [AccessScopes, Readable, VisibleHashes],
})
export class AccessScopeModule {}
