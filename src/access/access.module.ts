import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { IdentityModule } from '../identity/contracts.js';
import { whenSearchOn } from '../platform/search/opensearch.config.js';
import { StorageModule } from '../storage/contracts.js';
import { CourseGrants } from './application/course-grants.js';
import { CourseProcessing } from './application/course-processing.js';
import { CourseReader } from './application/course-reader.js';
import { CourseShowing } from './application/course-showing.js';
import { PageRenderer } from './application/renderer.js';
import { Downloads } from './application/downloads.js';
import { HubCourses } from './application/hub-courses.js';
import { ShowOwnTopItemHandler } from './application/own-top-items.js';
import { DownloadRequests } from './domain/download-requests.js';
import { CourseAccessController } from './infrastructure/http/course-access.controller.js';
import { CoursesController } from './infrastructure/http/courses.controller.js';
import { DownloadsController } from './infrastructure/http/downloads.controller.js';
import { FilesController } from './infrastructure/http/files.controller.js';
import { HubCoursesController } from './infrastructure/http/hub-courses.controller.js';
import { ItemsController } from './infrastructure/http/items.controller.js';
import { CourseTools } from './infrastructure/mcp/course.tools.js';
import { McpHttpController } from './infrastructure/mcp/mcp-http.controller.js';
import { McpRequestMiddleware } from './infrastructure/mcp/mcp-request.middleware.js';
import { SharpPdfiumRenderer } from './infrastructure/view/sharp-pdfium-renderer.js';
import { RedisDownloadRequests } from './infrastructure/redis-download-requests.js';
import { throttlerOptions } from './infrastructure/throttle.js';
import { AccessScopeModule } from './scope.module.js';
import { AccessSearchModule } from './search.module.js';

// How users read the hub, the REST API and MCP, and how admins say who reads
// which course. Over catalog, identity and connections: every read goes
// through CourseReader, every search through CourseSearch, both cut to the
// user's AccessScope (Readable), every grant through CourseGrants. A user
// hides a course and shows it again through CourseShowing, which
// connections keeps; and shows a top item of their own (an uploads
// folder) in a course they read (ShowOwnTopItemCommand).
@Module({
  imports: [
    // the named limits routes take with @Limited()
    ThrottlerModule.forRootAsync({
      inject: [Reflector],
      useFactory: throttlerOptions,
    }),
    // MCP's @McpAuth() guard authenticates through it, and its Origin check
    // takes the hub's trusted origins
    IdentityModule,
    StorageModule,
    // who reads what, for every read
    AccessScopeModule,
    // the search route and tool, with processing's index
    whenSearchOn(AccessSearchModule),
  ],
  controllers: [
    CoursesController,
    ItemsController,
    FilesController,
    DownloadsController,
    CourseAccessController,
    HubCoursesController,
    McpHttpController,
    CourseTools,
  ],
  providers: [
    CourseReader,
    CourseShowing,
    CourseProcessing,
    { provide: PageRenderer, useClass: SharpPdfiumRenderer },
    Downloads,
    { provide: DownloadRequests, useClass: RedisDownloadRequests },
    CourseGrants,
    HubCourses,
    ShowOwnTopItemHandler,
  ],
})
export class AccessModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpRequestMiddleware).forRoutes(McpHttpController);
  }
}
