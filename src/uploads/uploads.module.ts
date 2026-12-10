import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CatalogModule } from '../catalog/catalog.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { StorageModule } from '../storage/contracts.js';
import {
  UploadCourses,
  UploadRuns,
  UploadSpaces,
  UploadTree,
} from './application/ports.js';
import { Uploads } from './application/uploads.js';
import {
  CqrsUploadCourses,
  CqrsUploadSpaces,
  CqrsUploadTree,
  WriterUploadRuns,
} from './infrastructure/adapters.js';
import { TusController } from './infrastructure/http/tus.controller.js';
import { UploadsController } from './infrastructure/http/uploads.controller.js';
import { TusUploads } from './infrastructure/tus-uploads.js';
import { UploadsConnector } from './infrastructure/uploads.connector.js';
import { uploadsConfig } from './uploads.config.js';

// A user's own files (README, Uploads): the built-in `uploads` connector,
// every user's for themselves, their connection made on first use
// (connections); files come by tus, folders by REST, each write a run of
// that connection (runs' UserRuns) through catalog's RunWriter, so they're
// processed, indexed and read as any source's. A top folder is shown in a
// course the user reads through access.
@Module({
  imports: [
    ConfigModule.forFeature(uploadsConfig),
    CatalogModule,
    RunsModule,
    StorageModule,
  ],
  // the REST routes first: tus' take any one part after /me/uploads
  controllers: [UploadsController, TusController],
  providers: [
    UploadsConnector,
    Uploads,
    TusUploads,
    { provide: UploadSpaces, useClass: CqrsUploadSpaces },
    { provide: UploadTree, useClass: CqrsUploadTree },
    { provide: UploadRuns, useClass: WriterUploadRuns },
    { provide: UploadCourses, useClass: CqrsUploadCourses },
  ],
})
export class UploadsModule {}
