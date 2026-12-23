import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { CatalogModule } from '../catalog/contracts.js';
import { ConnectionsModule } from '../connections/contracts.js';
import { IdentityModule } from '../identity/contracts.js';
import { ProcessingModule } from '../processing/contracts.js';
import { StorageModule } from '../storage/contracts.js';
import { CourseProcessing } from './application/course-processing.js';
import { CourseReader } from './application/course-reader.js';
import { CourseModes } from './application/course-modes.js';
import { CoursePlacing } from './application/course-placement.js';
import { PageRenderer } from './application/renderer.js';
import { Downloads } from './application/downloads.js';
import { DownloadRequests } from './domain/download-requests.js';
import { CoursesController } from './infrastructure/http/courses.controller.js';
import { DownloadsController } from './infrastructure/http/downloads.controller.js';
import { FilesController } from './infrastructure/http/files.controller.js';
import { ItemsController } from './infrastructure/http/items.controller.js';
import { PlacementsController } from './infrastructure/http/placements.controller.js';
import { CourseTools } from './infrastructure/mcp/course.tools.js';
import { McpHttpController } from './infrastructure/mcp/mcp-http.controller.js';
import { McpRequestMiddleware } from './infrastructure/mcp/mcp-request.middleware.js';
import { SharpPdfiumRenderer } from './infrastructure/view/sharp-pdfium-renderer.js';
import { RedisDownloadRequests } from './infrastructure/redis-download-requests.js';
import { AccessScopeModule } from './scope.module.js';
import { AccessSearchModule } from './search.module.js';

// How users read the hub, the REST API and MCP. Over catalog, identity and
// connections: every read goes through CourseReader, every search through
// CourseSearch, both cut to the user's AccessScope (Readable). A user
// sets where they find a course (README, Course modes) through CourseModes,
// which connections keeps; and shows a course of their own in another course they
// read (README, Course placement) by CoursePlacing, which their
// uploads' folders take too.
@Module({
  imports: [
    // MCP's @McpAuth() guard authenticates through it, and its Origin check
    // takes the hub's trusted origins
    IdentityModule,
    // what a course holds, the connections it is read through, its texts
    CatalogModule,
    ConnectionsModule,
    ProcessingModule,
    StorageModule,
    // who reads what, for every read
    AccessScopeModule,
    // the search route and tool, with processing's index
    AccessSearchModule,
  ],
  controllers: [
    CoursesController,
    ItemsController,
    FilesController,
    DownloadsController,
    PlacementsController,
    McpHttpController,
    CourseTools,
  ],
  providers: [
    CourseReader,
    CourseModes,
    CourseProcessing,
    { provide: PageRenderer, useClass: SharpPdfiumRenderer },
    Downloads,
    { provide: DownloadRequests, useClass: RedisDownloadRequests },
    CoursePlacing,
  ],
  // for uploads, whose top folders are placed as courses
  exports: [CoursePlacing],
})
export class AccessModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpRequestMiddleware).forRoutes(McpHttpController);
  }
}
