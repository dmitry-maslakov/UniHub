import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { IdentityModule } from '../identity/contracts.js';
import { whenSearchOn } from '../platform/search/opensearch.config.js';
import { StorageModule } from '../storage/contracts.js';
import { CourseGrants } from './application/course-grants.js';
import { CourseProcessing } from './application/course-processing.js';
import { CourseReader } from './application/course-reader.js';
import { ConnectionModes } from './application/connection-modes.js';
import { CourseModes } from './application/course-modes.js';
import { PlaceCourseHandler } from './application/course-placement.js';
import { PageRenderer } from './application/renderer.js';
import { Downloads } from './application/downloads.js';
import { HubCourses } from './application/hub-courses.js';
import { DownloadRequests } from './domain/download-requests.js';
import { CourseAccessController } from './infrastructure/http/course-access.controller.js';
import { CoursesController } from './infrastructure/http/courses.controller.js';
import { DownloadsController } from './infrastructure/http/downloads.controller.js';
import { FilesController } from './infrastructure/http/files.controller.js';
import { HubCoursesController } from './infrastructure/http/hub-courses.controller.js';
import { ItemsController } from './infrastructure/http/items.controller.js';
import { PlacementsController } from './infrastructure/http/placements.controller.js';
import { SubscriptionsController } from './infrastructure/http/subscriptions.controller.js';
import { CourseTools } from './infrastructure/mcp/course.tools.js';
import { McpHttpController } from './infrastructure/mcp/mcp-http.controller.js';
import { McpRequestMiddleware } from './infrastructure/mcp/mcp-request.middleware.js';
import { SharpPdfiumRenderer } from './infrastructure/view/sharp-pdfium-renderer.js';
import { RedisDownloadRequests } from './infrastructure/redis-download-requests.js';
import { AccessScopeModule } from './scope.module.js';
import { AccessSearchModule } from './search.module.js';

// How users read the hub, the REST API and MCP, and how admins say who reads
// which course. Over catalog, identity and connections: every read goes
// through CourseReader, every search through CourseSearch, both cut to the
// user's AccessScope (Readable), every grant through CourseGrants. A user
// sets where they find a course (README, Course modes) through CourseModes,
// which connections keeps, the old clients' subscriptions through
// ConnectionModes; and shows a course of their own in another course they
// read (README, Course placement) by PlaceCourseCommand, which their
// uploads' folders take too.
@Module({
  imports: [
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
    SubscriptionsController,
    PlacementsController,
    McpHttpController,
    CourseTools,
  ],
  providers: [
    CourseReader,
    CourseModes,
    ConnectionModes,
    CourseProcessing,
    { provide: PageRenderer, useClass: SharpPdfiumRenderer },
    Downloads,
    { provide: DownloadRequests, useClass: RedisDownloadRequests },
    CourseGrants,
    HubCourses,
    PlaceCourseHandler,
  ],
})
export class AccessModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpRequestMiddleware).forRoutes(McpHttpController);
  }
}
