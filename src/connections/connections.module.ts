import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { ConnectorClientModule } from '../runs/contracts.js';
import { Configure } from './application/configure.js';
import { Connections } from './application/connections.js';
import { Connectors } from './application/connectors.js';
import {
  AccessibleConnectionsHandler,
  AnnounceManifestHandler,
  ConnectionsOfConnectorHandler,
  ConnectionsOfUserHandler,
  ConnectorHandler,
  ConnectorOfKeyHandler,
  ConnectorsHandler,
  EnsureOwnConnectionHandler,
  OwnConnectionHandler,
  CoursePlacementsOfHandler,
  CourseSettingsOfHandler,
  GroupConnectionsHandler,
  PushRunHandler,
  RejectConnectionHandler,
  RemoveCoursePlacementHandler,
  ResetCourseModeHandler,
  RunConnectionHandler,
  SetCourseModeHandler,
  SetCoursePlacementHandler,
  UserDeletedHandler,
} from './application/handlers.js';
import { CoursePlacements } from './application/course-placements.js';
import { CourseSettings } from './application/course-settings.js';
import { ConnectorKeys } from './application/keys.js';
import {
  AdminsPort,
  BuiltinConnectors,
  ConnectorTransport,
  GroupDirectory,
  GroupsPort,
} from './application/ports.js';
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
  AdminConnectionsController,
  AdminConnectorsController,
} from './infrastructure/http/admin-connections.controller.js';
import {
  ConnectionsController,
  ConnectorsController,
} from './infrastructure/http/connections.controller.js';
import {
  IdentityAdmins,
  IdentityGroupDirectory,
  IdentityGroups,
} from './infrastructure/identity.adapters.js';
import { InProcessTransport } from './infrastructure/in-process/in-process.transport.js';
import { NestBuiltinConnectors } from './infrastructure/in-process/nest-builtin-connectors.js';
import { TransportRouter } from './infrastructure/transport-router.js';
import { PrismaConnectionRepository } from './infrastructure/prisma-connection.repository.js';
import { PrismaConnectorKeyRepository } from './infrastructure/prisma-connector-key.repository.js';
import { PrismaCoursePlacementRepository } from './infrastructure/prisma-course-placement.repository.js';
import { PrismaCourseSettingRepository } from './infrastructure/prisma-course-setting.repository.js';
import { PrismaConnectorRepository } from './infrastructure/prisma-connector.repository.js';

// Connectors and their connections (connectors-v3.md, §2, §5, §8): the
// registry of connectors, the built-in ones found in process and the
// external ones the operator registers, with their keys; connections made
// step by step with their connector (Configure), owned by a user or, made
// by an admin, by a group, their secrets sealed apart (SecretsVault); and
// the mode each user keeps each of their courses in (README, Course
// modes) and where they show one in another (Course placement). The hub
// knows no source here: a connector's manifest says what it connects.
// Tells runs when a run is asked for, and the rest when a connection goes
// (events). Answers access which connections a user reads through, runs a
// connection with its secrets, the connectors there are and their
// connections, and transports whose a key is; starts a push connector's
// run through its transport (PushRunCommand).
@Module({
  imports: [
    ConfigModule.forFeature(connectionsConfig),
    DiscoveryModule,
    ConnectorClientModule,
  ],
  controllers: [
    ConnectorsController,
    ConnectionsController,
    AdminConnectionsController,
    AdminConnectorsController,
  ],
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
    InProcessTransport,
    { provide: ConnectorTransport, useClass: TransportRouter },
    { provide: GroupsPort, useClass: IdentityGroups },
    { provide: AdminsPort, useClass: IdentityAdmins },
    { provide: GroupDirectory, useClass: IdentityGroupDirectory },
    Connectors,
    Connections,
    Configure,
    ConnectorKeys,
    CourseSettings,
    CoursePlacements,
    Seed,
    OwnConnections,
    AccessibleConnectionsHandler,
    ConnectionsOfUserHandler,
    RunConnectionHandler,
    ConnectorOfKeyHandler,
    ConnectorsHandler,
    ConnectorHandler,
    ConnectionsOfConnectorHandler,
    PushRunHandler,
    AnnounceManifestHandler,
    RejectConnectionHandler,
    GroupConnectionsHandler,
    CourseSettingsOfHandler,
    SetCourseModeHandler,
    ResetCourseModeHandler,
    CoursePlacementsOfHandler,
    SetCoursePlacementHandler,
    RemoveCoursePlacementHandler,
    UserDeletedHandler,
    OwnConnectionHandler,
    EnsureOwnConnectionHandler,
  ],
})
export class ConnectionsModule {}
