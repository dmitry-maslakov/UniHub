import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/contracts.js';
import { catalogConfig } from './catalog.config.js';
import { Lifecycle } from './application/lifecycle.js';
import { RunWriter } from './application/run-writer.js';
import { LifecycleStore } from './domain/lifecycle/lifecycle.store.js';
import { LifecycleSchedule } from './infrastructure/lifecycle.schedule.js';
import { PrismaLifecycleStore } from './infrastructure/prisma-lifecycle.store.js';
import { ConnectionFacts, RunLog } from './application/run.ports.js';
import { RunStore } from './domain/run/run.store.js';
import {
  PrismaConnectionFacts,
  PrismaRunLog,
} from './infrastructure/prisma-run.ports.js';
import { PrismaRunStore } from './infrastructure/prisma-run.store.js';
import {
  CreateCourseHandler,
  LinkOwnTopItemHandler,
  LinkTopItemHandler,
  UnlinkOwnTopItemHandler,
  UnlinkTopItemHandler,
} from './application/course.handlers.js';
import { CourseLinkRepository } from './domain/course-link/course-link.repository.js';
import { OwnTopItems } from './domain/course-link/own-top-items.js';
import { CourseRepository } from './domain/course/course.repository.js';
import { CoursesAdminController } from './infrastructure/http/courses-admin.controller.js';
import { PrismaCourseLinkRepository } from './infrastructure/prisma-course-link.repository.js';
import { PrismaCourseRepository } from './infrastructure/prisma-course.repository.js';
import { PrismaOwnTopItems } from './infrastructure/prisma-own-top-items.js';
import {
  CourseRootsHandler,
  GrantSourcesHandler,
  ConnectionTopItemsHandler,
  SetsInUseHandler,
  VisibleHashesHandler,
} from './infrastructure/read/access.read.js';
import {
  ListHubCoursesHandler,
  ListLinkableTopItemsHandler,
} from './infrastructure/read/admin.read.js';
import {
  ContentNamesHandler,
  HeldContentsHandler,
  LinkedTextHandler,
  ListFindingsHandler,
  ListLinkedContentsHandler,
  ListLinkedTextsHandler,
  TextNamesHandler,
} from './infrastructure/read/content.read.js';
import {
  FindCourseHandler,
  ListCoursesHandler,
} from './infrastructure/read/courses.read.js';
import {
  GetCourseFileHandler,
  ListCourseContentsHandler,
  ListCourseFilesHandler,
} from './infrastructure/read/files.read.js';
import {
  GetCourseItemHandler,
  GetTextHandler,
  ListCourseItemsHandler,
} from './infrastructure/read/items.read.js';
import { OwnUsageHandler } from './application/own.handlers.js';
import {
  OwnItemHandler,
  OwnSubtreeHandler,
} from './infrastructure/read/own.read.js';
import {
  GetFileHandler,
  GetItemHandler,
  GetPortalCourseHandler,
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
    Lifecycle,
    LifecycleSchedule,
    { provide: LifecycleStore, useClass: PrismaLifecycleStore },
    { provide: RunStore, useClass: PrismaRunStore },
    { provide: ConnectionFacts, useClass: PrismaConnectionFacts },
    { provide: RunLog, useClass: PrismaRunLog },
    { provide: CourseRepository, useClass: PrismaCourseRepository },
    { provide: CourseLinkRepository, useClass: PrismaCourseLinkRepository },
    { provide: OwnTopItems, useClass: PrismaOwnTopItems },
    CreateCourseHandler,
    LinkTopItemHandler,
    UnlinkTopItemHandler,
    LinkOwnTopItemHandler,
    UnlinkOwnTopItemHandler,
    ListCoursesHandler,
    FindCourseHandler,
    ListCourseItemsHandler,
    GetCourseItemHandler,
    GetTextHandler,
    ListCourseFilesHandler,
    GetCourseFileHandler,
    ListCourseContentsHandler,
    ListHubCoursesHandler,
    ListLinkableTopItemsHandler,
    GetPortalCourseHandler,
    GetItemHandler,
    GetFileHandler,
    SetsInUseHandler,
    CourseRootsHandler,
    GrantSourcesHandler,
    ConnectionTopItemsHandler,
    VisibleHashesHandler,
    ContentNamesHandler,
    HeldContentsHandler,
    ListLinkedContentsHandler,
    LinkedTextHandler,
    ListLinkedTextsHandler,
    TextNamesHandler,
    ListFindingsHandler,
    OwnItemHandler,
    OwnSubtreeHandler,
    OwnUsageHandler,
  ],
  exports: [RunWriter],
})
export class CatalogModule {}
