import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/contracts.js';
import { ConnectionsModule } from '../connections/contracts.js';
import { IdentityModule } from '../identity/contracts.js';
import { ProcessingModule } from '../processing/contracts.js';
import { CourseSearch } from './application/course-search.js';
import { AccessScopeModule } from './scope.module.js';
import { SearchController } from './infrastructure/http/search.controller.js';
import { SearchTools } from './infrastructure/mcp/search.tools.js';

// Search over what a user may read, as a route and a tool. Imported only
// when search is on (access.module.ts): otherwise the route is a 404 and the
// tool isn't listed.
@Module({
  imports: [
    AccessScopeModule,
    IdentityModule,
    CatalogModule,
    ConnectionsModule,
    ProcessingModule,
  ],
  controllers: [SearchController, SearchTools],
  providers: [CourseSearch],
})
export class AccessSearchModule {}
