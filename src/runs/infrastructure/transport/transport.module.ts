import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerStorageService } from '@nestjs/throttler';
// the module itself, as AppModule has it: RunWriter is its provider
import { CatalogModule } from '../../../catalog/catalog.module.js';
import { roleConfig } from '../../../platform/role/role.config.js';
import { RunAccess } from '../../application/run-access.js';
import { BlobsController } from './blobs.controller.js';
import { CallerAuth } from './auth.interceptor.js';
import { ConnectExpress } from './connect-express.js';
import { ConnectRouter } from './connect-router.js';
import { ConnectRoutes } from './connect-routes.js';
import { HubService } from './hub.service.js';
import { KeyThrottle } from './key-throttle.js';
import { StubRunAccess } from './stub-run-access.js';
import { transportConfig } from './transport.config.js';

// What a connector calls the hub with (connectors-v3.md, §8): the Hub
// service over gRPC, gRPC-web and Connect on the h2c server (GRPC_URL) and,
// for Connect over HTTP, in the API at /api/connector/v2 (app.setup.ts),
// with the blobs by PUT; the run's writes go to catalog's RunWriter, the
// asks for work to the run queue (RunAccess).
@Module({
  imports: [
    ConfigModule.forFeature(transportConfig),
    ConfigModule.forFeature(roleConfig),
    CatalogModule,
  ],
  controllers: [BlobsController],
  providers: [
    // till the run queue provides it
    { provide: RunAccess, useClass: StubRunAccess },
    ThrottlerStorageService,
    KeyThrottle,
    CallerAuth,
    HubService,
    ConnectRoutes,
    ConnectRouter,
    ConnectExpress,
  ],
  exports: [ConnectExpress, ConnectRouter],
})
export class RunsTransportModule {}
