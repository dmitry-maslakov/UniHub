import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/contracts.js';
import { catalogConfig } from './catalog.config.js';
import { RunWriter } from './application/run-writer.js';
import { ConnectionFacts, RunLog } from './application/run.ports.js';
import { RunStore } from './domain/run/run.store.js';
import {
  PrismaConnectionFacts,
  PrismaRunLog,
} from './infrastructure/prisma-run.ports.js';
import { PrismaRunStore } from './infrastructure/prisma-run.store.js';
import {
  CreateCourseHandler,
  LinkPortalCourseHandler,
  UnlinkPortalCourseHandler,
} from './application/course.handlers.js';
import { CourseLinkRepository } from './domain/course-link/course-link.repository.js';
import { CourseRepository } from './domain/course/course.repository.js';
import { PortalCourseRepository } from './domain/portal-course/portal-course.repository.js';
import { CoursesAdminController } from './infrastructure/http/courses-admin.controller.js';
import { PrismaCourseLinkRepository } from './infrastructure/prisma-course-link.repository.js';
import { PrismaCourseRepository } from './infrastructure/prisma-course.repository.js';
import { PrismaPortalCourseRepository } from './infrastructure/prisma-portal-course.repository.js';
import {
  CourseRootsHandler,
  GrantSourcesHandler,
  SetsInUseHandler,
  VisibleHashesHandler,
} from './infrastructure/read/access.read.js';
import {
  ContentNamesHandler,
  FindNamedCourseHandler,
  LinkedTextHandler,
  ListFindingsHandler,
  ListLinkedContentsHandler,
  ListLinkedTextsHandler,
  TextNamesHandler,
} from './infrastructure/read/content.read.js';
import {
  ListPortalCatalogHandler,
  ListSharedPortalCoursesHandler,
} from './infrastructure/read/catalog.read.js';
import {
  FindCourseHandler,
  GetPortalCourseHandler,
  ListCoursesHandler,
  ListHubCoursesHandler,
} from './infrastructure/read/courses.read.js';
import {
  FindFileHandler,
  GetCourseFileHandler,
  GetFileHandler,
  ListCourseFilesHandler,
  ListFilesOfContentHandler,
  ListFilesWithContentHandler,
  ListVisibleContentHandler,
  ListVisibleKeysHandler,
} from './infrastructure/read/files.read.js';
import {
  GetCourseItemHandler,
  GetItemHandler,
  ListCourseItemsHandler,
  ListItemsHandler,
  ListVisibleItemsHandler,
} from './infrastructure/read/items.read.js';

// What connectors report, as items and the links connections have to
// them (connectors-v3.md, §2-§4), and the courses admins make of it. Runs
// write through RunWriter; queries read the database straight into what
// other modules get.
@Module({
  imports: [ConfigModule.forFeature(catalogConfig), StorageModule],
  controllers: [CoursesAdminController],
  providers: [
    RunWriter,
    { provide: RunStore, useClass: PrismaRunStore },
    { provide: ConnectionFacts, useClass: PrismaConnectionFacts },
    { provide: RunLog, useClass: PrismaRunLog },
    { provide: PortalCourseRepository, useClass: PrismaPortalCourseRepository },
    { provide: CourseRepository, useClass: PrismaCourseRepository },
    { provide: CourseLinkRepository, useClass: PrismaCourseLinkRepository },
    CreateCourseHandler,
    LinkPortalCourseHandler,
    UnlinkPortalCourseHandler,
    ListCoursesHandler,
    ListHubCoursesHandler,
    FindCourseHandler,
    GetPortalCourseHandler,
    ListCourseItemsHandler,
    GetCourseItemHandler,
    ListVisibleItemsHandler,
    GetItemHandler,
    ListItemsHandler,
    ListCourseFilesHandler,
    GetCourseFileHandler,
    ListVisibleContentHandler,
    ListVisibleKeysHandler,
    GetFileHandler,
    FindFileHandler,
    ListFilesOfContentHandler,
    ListFilesWithContentHandler,
    ListPortalCatalogHandler,
    ListSharedPortalCoursesHandler,
    SetsInUseHandler,
    CourseRootsHandler,
    GrantSourcesHandler,
    VisibleHashesHandler,
    ContentNamesHandler,
    ListLinkedContentsHandler,
    LinkedTextHandler,
    ListLinkedTextsHandler,
    TextNamesHandler,
    ListFindingsHandler,
    FindNamedCourseHandler,
  ],
  exports: [RunWriter],
})
export class CatalogModule {}
