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
import {
  PrismaOwnedConnections,
  PrismaUserGroups,
} from './infrastructure/prisma-scope-owners.js';
import { RedisVisibleHashCache } from './infrastructure/redis-visible-hashes.js';

// Who reads what (AccessScopes), what they read through it (Readable) and
// the bytes they read (VisibleHashes), for access's reads and for its
// search, which is a module of its own
@Module({
  providers: [
    AccessScopes,
    Readable,
    VisibleHashes,
    { provide: UserGroups, useClass: PrismaUserGroups },
    { provide: OwnedConnections, useClass: PrismaOwnedConnections },
    { provide: VisibleHashCache, useClass: RedisVisibleHashCache },
  ],
  exports: [AccessScopes, Readable, VisibleHashes],
})
export class AccessScopeModule {}
