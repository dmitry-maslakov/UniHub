import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ConnectionsModule } from '../connections/connections.module.js';
import { roleConfig } from '../platform/role/role.config.js';
import { Executor } from './application/executor.js';
import {
  ConnectionRemovedHandler,
  RunRequestedHandler,
} from './application/handlers.js';
import { RunViews } from './application/history.js';
import { RunSessions } from './application/run-sessions.js';
import { Runs } from './application/runs.js';
import { RunScheduler } from './application/scheduler.js';
import { UserRuns } from './application/user-runs.js';
import { RunQueue } from './infrastructure/bullmq/run-queue.js';
import {
  RUN_SCHEDULES_QUEUE,
  RunScheduleTicks,
  RunSchedules,
} from './infrastructure/bullmq/run-schedules.js';
import { RunWorkers } from './infrastructure/bullmq/run-workers.js';
import {
  AdminRunsController,
  RunsController,
} from './infrastructure/http/runs.controller.js';
import { BuiltinRunners } from './infrastructure/in-process/builtin-runners.js';
import { RunMetrics } from './infrastructure/run-metrics.js';
import { RunHistory, RunRepository } from './infrastructure/run.repository.js';
import { OpenedLeases } from './infrastructure/opened-leases.js';
import { CallerAuth } from './infrastructure/transport/auth.interceptor.js';
import { BlobsController } from './infrastructure/transport/blobs.controller.js';
import { ConnectExpress } from './infrastructure/transport/connect-express.js';
import { ConnectRouter } from './infrastructure/transport/connect-router.js';
import { HubService } from './infrastructure/transport/hub.service.js';
import { KeyThrottle } from './infrastructure/transport/key-throttle.js';
import { transportConfig } from './infrastructure/transport/transport.config.js';
import { runsConfig } from './runs.config.js';

// Runs of connections (connectors-v3.md, §8; the plan's step 6): one Run
// table of their history and status, whichever way they went, and their
// queue on BullMQ, a queue per connector. The hub queues runs on each
// connection's schedule and when asked (connections' RunRequestedEvent);
// a built-in connector's run in process (Executor), over the run writer.
// An external connector opens its own (OpenRun), whose lease its calls
// renew (RunSessions), and calls the hub's Hub service over gRPC on the h2c
// server (GRPC_URL) or by Connect in the API at /api/connector/v2
// (app.setup.ts), its blobs by PUT, served with the session's RunCtx. A
// user's own write to a connection of theirs (an upload) is a run too
// (UserRuns).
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
    ConnectionsModule,
  ],
  controllers: [RunsController, AdminRunsController, BlobsController],
  providers: [
    RunRepository,
    RunHistory,
    RunQueue,
    RunSchedules,
    OpenedLeases,
    BuiltinRunners,
    RunMetrics,
    Runs,
    RunSessions,
    UserRuns,
    Executor,
    RunScheduler,
    RunViews,
    RunRequestedHandler,
    ConnectionRemovedHandler,
    RunScheduleTicks,
    RunWorkers,
    ThrottlerStorageService,
    KeyThrottle,
    CallerAuth,
    HubService,
    ConnectRouter,
    ConnectExpress,
  ],
  exports: [Runs, RunSessions, UserRuns, ConnectRouter, ConnectExpress],
})
export class RunsModule {}
