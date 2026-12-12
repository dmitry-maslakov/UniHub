import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { IdentityModule } from '../identity/contracts.js';
// its own file: runs' barrel loads this module's
import { transportConfig } from '../runs/infrastructure/transport/transport.config.js';
import { Configure } from './application/configure.js';
import { Connections } from './application/connections.js';
import { Connectors } from './application/connectors.js';
import { RunConnections } from './application/run-connections.js';
import { UserDeletedHandler } from './application/user-deleted.handler.js';
import { CoursePlacements } from './application/course-placements.js';
import { CourseSettings } from './application/course-settings.js';
import { ConnectorKeys } from './application/keys.js';
import { BuiltinConnectors, ConnectorTransport } from './application/ports.js';
import { OwnConnections } from './application/own-connections.js';
import { Seed } from './application/seed.js';
import { connectionsConfig } from './connections.config.js';
import { ConnectionRepository } from './domain/connection.js';
import { ConnectorRepository } from './domain/connector.js';
import { CoursePlacementRepository } from './domain/course-placements.js';
import { CourseSettingRepository } from './domain/course-settings.js';
import { ConnectorKeyRepository } from './domain/keys.js';
import { SecretsVault } from './domain/secrets-vault.js';
import { AesGcmVault } from './infrastructure/aes-gcm.vault.js';
import {
  ConnectionsController,
  ConnectorsController,
} from './infrastructure/http/connections.controller.js';
import { InProcessTransport } from './infrastructure/in-process/in-process.transport.js';
import { NestBuiltinConnectors } from './infrastructure/in-process/nest-builtin-connectors.js';
import { PrismaConnectionRepository } from './infrastructure/prisma-connection.repository.js';
import { PrismaConnectorKeyRepository } from './infrastructure/prisma-connector-key.repository.js';
import { PrismaCoursePlacementRepository } from './infrastructure/prisma-course-placement.repository.js';
import { PrismaCourseSettingRepository } from './infrastructure/prisma-course-setting.repository.js';
import { PrismaConnectorRepository } from './infrastructure/prisma-connector.repository.js';

// Connectors and their connections (connectors-v3.md, §2, §5, §8): the
// registry of connectors, the built-in ones found in process and the
// external ones the operator registers, with their keys; connections made
// with their connector (Configure), owned by a user or, made by the seed,
// by a group, their secrets sealed apart (SecretsVault); and
// the mode each user keeps each of their courses in (README, Course
// modes) and where they show one in another (Course placement). The hub
// knows no source here: a connector's manifest says what it connects.
// Tells runs when a run is asked for, and the rest when a connection goes
// (events). Gives access which connections a user reads through and their
// course settings and placements, runs a connection with its secrets, the
// connectors there are and their connections, and whose a connector's key
// is (RunConnections, ConnectorKeys).
@Module({
  imports: [
    ConfigModule.forFeature(connectionsConfig),
    // a built-in connector's Configure takes as long as a call may
    ConfigModule.forFeature(transportConfig),
    DiscoveryModule,
    // the groups a user is in, and the seed's
    IdentityModule,
  ],
  controllers: [ConnectorsController, ConnectionsController],
  providers: [
    { provide: ConnectionRepository, useClass: PrismaConnectionRepository },
    { provide: ConnectorRepository, useClass: PrismaConnectorRepository },
    { provide: ConnectorKeyRepository, useClass: PrismaConnectorKeyRepository },
    {
      provide: CourseSettingRepository,
      useClass: PrismaCourseSettingRepository,
    },
    {
      provide: CoursePlacementRepository,
      useClass: PrismaCoursePlacementRepository,
    },
    { provide: SecretsVault, useClass: AesGcmVault },
    NestBuiltinConnectors,
    { provide: BuiltinConnectors, useExisting: NestBuiltinConnectors },
    { provide: ConnectorTransport, useClass: InProcessTransport },
    Connectors,
    Connections,
    Configure,
    ConnectorKeys,
    CourseSettings,
    CoursePlacements,
    Seed,
    OwnConnections,
    RunConnections,
    UserDeletedHandler,
  ],
  // for access, runs and uploads
  exports: [
    RunConnections,
    Connectors,
    ConnectorKeys,
    CourseSettings,
    CoursePlacements,
    OwnConnections,
  ],
})
export class ConnectionsModule {}
