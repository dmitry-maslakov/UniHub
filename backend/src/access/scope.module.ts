import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/contracts.js';
import { ConnectionsModule } from '../connections/contracts.js';
import { IdentityModule } from '../identity/contracts.js';
import { ProcessingModule } from '../processing/contracts.js';
import { Readable } from './application/readable.js';
import { AccessScopes, OwnedConnections } from './application/scope.js';
import {
  VisibleHashCache,
  VisibleHashes,
} from './application/visible-hashes.js';
import { PrismaOwnedConnections } from './infrastructure/prisma-scope-owners.js';
import { RedisVisibleHashCache } from './infrastructure/redis-visible-hashes.js';

// Who reads what (AccessScopes), what they read through it (Readable) and
// the bytes they read (VisibleHashes), for access's reads and for its
// search, which is a module of its own. Over identity (who stands where,
// their groups), catalog, connections and processing
@Module({
  imports: [IdentityModule, CatalogModule, ConnectionsModule, ProcessingModule],
  providers: [
    AccessScopes,
    Readable,
    VisibleHashes,
    { provide: OwnedConnections, useClass: PrismaOwnedConnections },
    { provide: VisibleHashCache, useClass: RedisVisibleHashCache },
  ],
  exports: [AccessScopes, Readable, VisibleHashes],
})
export class AccessScopeModule {}
