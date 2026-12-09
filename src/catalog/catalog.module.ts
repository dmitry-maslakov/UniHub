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
  LinkTopItemHandler,
  UnlinkTopItemHandler,
} from './application/course.handlers.js';
import { CourseLinkRepository } from './domain/course-link/course-link.repository.js';
import { CourseRepository } from './domain/course/course.repository.js';
import { CoursesAdminController } from './infrastructure/http/courses-admin.controller.js';
import { PrismaCourseLinkRepository } from './infrastructure/prisma-course-link.repository.js';
import { PrismaCourseRepository } from './infrastructure/prisma-course.repository.js';
import {
  CourseRootsHandler,
  GrantSourcesHandler,
  SetsInUseHandler,
  VisibleHashesHandler,
} from './infrastructure/read/access.read.js';
import {
  ListHubCoursesHandler,
  ListLinkableTopItemsHandler,
} from './infrastructure/read/admin.read.js';
import {
  FindCourseHandler,
  ListCoursesHandler,
} from './infrastructure/read/courses.read.js';
import {
  GetCourseFileHandler,
  ListCourseContentsHandler,
  ListCourseFilesHandler,
  ListVisibleContentHandler,
} from './infrastructure/read/files.read.js';
import {
  GetCourseItemHandler,
  GetTextHandler,
  ListCourseItemsHandler,
  ListVisibleItemsHandler,
} from './infrastructure/read/items.read.js';
import {
  GetFileHandler,
  GetItemHandler,
  GetPortalCourseHandler,
  ListFilesOfContentHandler,
  ListFilesWithContentHandler,
  ListItemsHandler,
} from './infrastructure/read/records.read.js';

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
    { provide: CourseRepository, useClass: PrismaCourseRepository },
    { provide: CourseLinkRepository, useClass: PrismaCourseLinkRepository },
    CreateCourseHandler,
    LinkTopItemHandler,
    UnlinkTopItemHandler,
    ListCoursesHandler,
    FindCourseHandler,
    ListCourseItemsHandler,
    GetCourseItemHandler,
    ListVisibleItemsHandler,
    GetTextHandler,
    ListCourseFilesHandler,
    GetCourseFileHandler,
    ListCourseContentsHandler,
    ListVisibleContentHandler,
    ListHubCoursesHandler,
    ListLinkableTopItemsHandler,
    GetPortalCourseHandler,
    GetItemHandler,
    GetFileHandler,
    ListFilesOfContentHandler,
    ListItemsHandler,
    ListFilesWithContentHandler,
    SetsInUseHandler,
    CourseRootsHandler,
    GrantSourcesHandler,
    VisibleHashesHandler,
  ],
  exports: [RunWriter],
})
export class CatalogModule {}
