import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { CatalogModule } from '../catalog/catalog.module.js';
import { roleConfig } from '../platform/role/role.config.js';
import { Executor } from './application/executor.js';
import {
  ConnectionRemovedHandler,
  ConnectorAnnouncedHandler,
  RunRequestedHandler,
} from './application/handlers.js';
import { RunViews } from './application/history.js';
import {
  BuiltinRunners,
  ConnectionsPort,
  OpenedLeases,
  RunHistory,
  RunMetrics,
  RunQueue,
  RunSchedules,
} from './application/ports.js';
import { PushRuns } from './application/push-runs.js';
import { RunSessions } from './application/run-sessions.js';
import { Runs } from './application/runs.js';
import { RunScheduler } from './application/scheduler.js';
import { UserRuns } from './application/user-runs.js';
import { RunRepository } from './domain/run.js';
import { BullmqRunQueues } from './infrastructure/bullmq/run-queues.js';
import {
  BullmqRunSchedules,
  RUN_SCHEDULES_QUEUE,
  RunScheduleTicks,
} from './infrastructure/bullmq/run-schedules.js';
import { RunWorkers } from './infrastructure/bullmq/run-workers.js';
import { CqrsConnections } from './infrastructure/connections.adapter.js';
import {
  AdminRunsController,
  RunsController,
} from './infrastructure/http/runs.controller.js';
import { SdkBuiltinRunners } from './infrastructure/in-process/sdk-builtin-runners.js';
import { OtelRunMetrics } from './infrastructure/otel-run-metrics.js';
import {
  PrismaRunHistory,
  PrismaRunRepository,
} from './infrastructure/prisma-run.repository.js';
import { RedisOpenedLeases } from './infrastructure/redis-opened-leases.js';
import { CallerAuth } from './infrastructure/transport/auth.interceptor.js';
import { BlobsController } from './infrastructure/transport/blobs.controller.js';
import { ConnectExpress } from './infrastructure/transport/connect-express.js';
import { ConnectRouter } from './infrastructure/transport/connect-router.js';
import { ConnectRoutes } from './infrastructure/transport/connect-routes.js';
import { HubService } from './infrastructure/transport/hub.service.js';
import { KeyThrottle } from './infrastructure/transport/key-throttle.js';
import { transportConfig } from './infrastructure/transport/transport.config.js';
import { runsConfig } from './runs.config.js';

// Runs of connections (connectors-v3.md, §8; the plan's step 6): one Run
// table of their history and status, whichever way they went, and their
// queue on BullMQ, a queue per connector. The hub queues runs on each
// connection's schedule and when asked (connections' RunRequestedEvent);
// a built-in connector's run in process (Executor), over the run writer;
// a push connector's are handed to it through its transport (Sync); a pull
// connector takes its own (NextRun) or opens one (OpenRun). A job's lock
// is its run's lease, which the run's calls renew (RunSessions): the
// transports serve those calls with the session's RunCtx. A connector
// calls the hub's Hub service over gRPC, gRPC-web and Connect on the h2c
// server (GRPC_URL) and, by Connect over HTTP, in the API at
// /api/connector/v2 (app.setup.ts), with the blobs by PUT. A user's own
// write to a connection of theirs (an upload) is a run too (UserRuns).
@Module({
  imports: [
    ConfigModule.forFeature(runsConfig),
    ConfigModule.forFeature(roleConfig),
    ConfigModule.forFeature(transportConfig),
    DiscoveryModule,
    BullModule.registerQueue({
      name: RUN_SCHEDULES_QUEUE,
      defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 },
    }),
    CatalogModule,
  ],
  controllers: [RunsController, AdminRunsController, BlobsController],
  providers: [
    { provide: RunRepository, useClass: PrismaRunRepository },
    { provide: RunHistory, useClass: PrismaRunHistory },
    BullmqRunQueues,
    { provide: RunQueue, useExisting: BullmqRunQueues },
    { provide: RunSchedules, useClass: BullmqRunSchedules },
    { provide: OpenedLeases, useClass: RedisOpenedLeases },
    { provide: ConnectionsPort, useClass: CqrsConnections },
    { provide: BuiltinRunners, useClass: SdkBuiltinRunners },
    { provide: RunMetrics, useClass: OtelRunMetrics },
    Runs,
    RunSessions,
    UserRuns,
    Executor,
    PushRuns,
    RunScheduler,
    RunViews,
    RunRequestedHandler,
    ConnectionRemovedHandler,
    ConnectorAnnouncedHandler,
    RunScheduleTicks,
    RunWorkers,
    ThrottlerStorageService,
    KeyThrottle,
    CallerAuth,
    HubService,
    ConnectRoutes,
    ConnectRouter,
    ConnectExpress,
  ],
  exports: [Runs, RunSessions, UserRuns, ConnectExpress, ConnectRouter],
})
export class RunsModule {}
