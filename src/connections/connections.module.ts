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
  PushRunHandler,
  HiddenCoursesOfHandler,
  HideCoursesHandler,
  RejectConnectionHandler,
  UnhideCoursesHandler,
  RunConnectionHandler,
  UserDeletedHandler,
} from './application/handlers.js';
import { HiddenCourses } from './application/hidden-courses.js';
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
import { Subscriptions } from './application/subscriptions.js';
import { connectionsConfig } from './connections.config.js';
import { ConnectionRepository } from './domain/connection.js';
import { ConnectorRepository } from './domain/connector.js';
import { HiddenCourseRepository } from './domain/hidden-courses.js';
import { ConnectorKeyRepository } from './domain/keys.js';
import { SecretsVault } from './domain/secrets-vault.js';
import { SubscriptionRepository } from './domain/subscriptions.js';
import { AesGcmVault } from './infrastructure/aes-gcm.vault.js';
import {
  AdminConnectionsController,
  AdminConnectorsController,
} from './infrastructure/http/admin-connections.controller.js';
import {
  ConnectionsController,
  ConnectorsController,
} from './infrastructure/http/connections.controller.js';
import { SubscriptionsController } from './infrastructure/http/subscriptions.controller.js';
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
import { PrismaHiddenCourseRepository } from './infrastructure/prisma-hidden-course.repository.js';
import { PrismaConnectorRepository } from './infrastructure/prisma-connector.repository.js';
import { PrismaSubscriptionRepository } from './infrastructure/prisma-subscription.repository.js';

// Connectors and their connections (connectors-v3.md, §2, §5, §8): the
// registry of connectors, the built-in ones found in process and the
// external ones the operator registers, with their keys; connections made
// step by step with their connector (Configure), owned by a user or, made
// by an admin, by a group, their secrets sealed apart (SecretsVault); and
// users' subscriptions to their groups' connections; and the courses each
// user hides from their own list. The hub knows no
// source here: a connector's manifest says what it connects.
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
    SubscriptionsController,
    AdminConnectionsController,
    AdminConnectorsController,
  ],
  providers: [
    { provide: ConnectionRepository, useClass: PrismaConnectionRepository },
    { provide: ConnectorRepository, useClass: PrismaConnectorRepository },
    { provide: ConnectorKeyRepository, useClass: PrismaConnectorKeyRepository },
    { provide: SubscriptionRepository, useClass: PrismaSubscriptionRepository },
    {
      provide: HiddenCourseRepository,
      useClass: PrismaHiddenCourseRepository,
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
    Subscriptions,
    ConnectorKeys,
    HiddenCourses,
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
    HiddenCoursesOfHandler,
    HideCoursesHandler,
    UnhideCoursesHandler,
    UserDeletedHandler,
    OwnConnectionHandler,
    EnsureOwnConnectionHandler,
  ],
})
export class ConnectionsModule {}
