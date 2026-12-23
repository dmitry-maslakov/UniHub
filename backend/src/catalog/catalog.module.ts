import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/contracts.js';
import { catalogConfig } from './catalog.config.js';
import { Lifecycle } from './application/lifecycle.js';
import { RunWriter } from './application/run-writer.js';
import { LifecycleSchedule } from './infrastructure/lifecycle.schedule.js';
import { ConnectionFacts, RunLog } from './infrastructure/run-facts.js';
import { RunStore } from './infrastructure/run.store.js';
import { AccessReads } from './infrastructure/read/access.read.js';
import { ContentReads } from './infrastructure/read/content.read.js';
import { CourseReads } from './infrastructure/read/courses.read.js';
import { OwnReads } from './infrastructure/read/own.read.js';
import { RecordReads } from './infrastructure/read/records.read.js';

// What connectors report, as items and the links connections have to
// them (connectors-v3.md, §2-§4). Runs write through RunWriter; the reads
// (infrastructure/read) take the database straight into what other modules
// get.
@Module({
  imports: [ConfigModule.forFeature(catalogConfig), StorageModule],
  providers: [
    RunWriter,
    Lifecycle,
    LifecycleSchedule,
    RunStore,
    ConnectionFacts,
    RunLog,
    CourseReads,
    AccessReads,
    ContentReads,
    RecordReads,
    OwnReads,
  ],
  exports: [
    RunWriter,
    CourseReads,
    AccessReads,
    ContentReads,
    RecordReads,
    OwnReads,
  ],
})
export class CatalogModule {}
