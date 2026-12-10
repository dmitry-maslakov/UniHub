import {
  CommandHandler,
  EventsHandler,
  QueryHandler,
  type ICommandHandler,
  type IEventHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { UserDeletedEvent } from '../../identity/contracts.js';
import {
  ConnectorRepository,
  type ConnectorEntry,
} from '../domain/connector.js';
import { ConnectionRepository, type Connection } from '../domain/connection.js';
import { ConnectorTransport } from './ports.js';
import { ConnectorKeys } from './keys.js';
import { Connections } from './connections.js';
import { Connectors } from './connectors.js';
import { HiddenCourses } from './hidden-courses.js';
import { OwnConnections } from './own-connections.js';
import {
  AccessibleConnectionsQuery,
  AnnounceManifestCommand,
  ConnectionsOfConnectorQuery,
  ConnectionsOfUserQuery,
  ConnectorOfKeyQuery,
  ConnectorQuery,
  ConnectorsQuery,
  EnsureOwnConnectionCommand,
  OwnConnectionQuery,
  PushRunCommand,
  HiddenCoursesOfQuery,
  HideCoursesCommand,
  RejectConnectionCommand,
  UnhideCoursesCommand,
  RunConnectionQuery,
  type AccessibleConnection,
  type ConnectionSummary,
  type RunConnection,
  type RunConnector,
} from './queries.js';
import { connectionView } from './views.js';

@QueryHandler(AccessibleConnectionsQuery)
export class AccessibleConnectionsHandler implements IQueryHandler<AccessibleConnectionsQuery> {
  constructor(private readonly connections: Connections) {}

  async execute({ userId }: AccessibleConnectionsQuery) {
    const now = new Date();
    return (await this.connections.accessible(userId)).map(
      ({ connection, subscribed }): AccessibleConnection => {
        const s = connection.snapshot;
        return {
          id: s.id,
          connectorId: s.connectorId,
          space: s.space,
          ownerType: s.owner.type,
          readable: connection.readableAt(now),
          epoch: s.epoch,
          subscribed,
        };
      },
    );
  }
}

@QueryHandler(ConnectionsOfUserQuery)
export class ConnectionsOfUserHandler implements IQueryHandler<ConnectionsOfUserQuery> {
  constructor(private readonly connections: Connections) {}

  async execute({ userId }: ConnectionsOfUserQuery) {
    return (await this.connections.ofUser(userId)).map(connectionView);
  }
}

@QueryHandler(RunConnectionQuery)
export class RunConnectionHandler implements IQueryHandler<RunConnectionQuery> {
  constructor(
    private readonly connections: Connections,
    private readonly connectors: ConnectorRepository,
    private readonly repository: ConnectionRepository,
  ) {}

  async execute({ connectionId }: RunConnectionQuery): Promise<RunConnection> {
    const { connection, secrets } =
      await this.connections.withSecrets(connectionId);
    const state = await this.repository.stateOf(connectionId);
    const s = connection.snapshot;
    const connector = await this.connectors.find(s.connectorId);
    return {
      id: s.id,
      connectorId: s.connectorId,
      kind: s.kind,
      space: s.space,
      trusted: connector?.trust === 'trusted',
      ownerType: s.owner.type,
      status: s.status,
      expiresAt: s.expiresAt,
      settings: s.settings,
      secrets,
      state,
    };
  }
}

const runConnector = (c: ConnectorEntry): RunConnector => ({
  id: c.id,
  transport: c.transport,
  trusted: c.trust === 'trusted',
  confirms: c.confirms,
  manifest: c.manifest,
});

@QueryHandler(ConnectorsQuery)
export class ConnectorsHandler implements IQueryHandler<ConnectorsQuery> {
  constructor(private readonly connectors: ConnectorRepository) {}

  async execute() {
    return (await this.connectors.all()).map(runConnector);
  }
}

@QueryHandler(ConnectorQuery)
export class ConnectorHandler implements IQueryHandler<ConnectorQuery> {
  constructor(private readonly connectors: ConnectorRepository) {}

  async execute({ connectorId }: ConnectorQuery) {
    const found = await this.connectors.find(connectorId);
    return found && runConnector(found);
  }
}

@QueryHandler(ConnectionsOfConnectorQuery)
export class ConnectionsOfConnectorHandler implements IQueryHandler<ConnectionsOfConnectorQuery> {
  constructor(private readonly connections: ConnectionRepository) {}

  async execute({ connectorId }: ConnectionsOfConnectorQuery) {
    return (await this.connections.ofConnector(connectorId)).map(
      ({ snapshot: s }): ConnectionSummary => ({
        id: s.id,
        kind: s.kind,
        settings: s.settings,
        status: s.status,
      }),
    );
  }
}

@CommandHandler(PushRunCommand)
export class PushRunHandler implements ICommandHandler<PushRunCommand> {
  constructor(
    private readonly connectors: Connectors,
    private readonly transport: ConnectorTransport,
  ) {}

  async execute({ connectorId, grant }: PushRunCommand) {
    await this.transport.sync(await this.connectors.get(connectorId), grant);
  }
}

@QueryHandler(ConnectorOfKeyQuery)
export class ConnectorOfKeyHandler implements IQueryHandler<ConnectorOfKeyQuery> {
  constructor(private readonly keys: ConnectorKeys) {}

  execute({ key }: ConnectorOfKeyQuery) {
    return this.keys.connectorOf(key);
  }
}

@CommandHandler(AnnounceManifestCommand)
export class AnnounceManifestHandler implements ICommandHandler<AnnounceManifestCommand> {
  constructor(private readonly connectors: Connectors) {}

  execute({ connectorId, manifest }: AnnounceManifestCommand) {
    return this.connectors.announce(connectorId, manifest);
  }
}

@CommandHandler(RejectConnectionCommand)
export class RejectConnectionHandler implements ICommandHandler<RejectConnectionCommand> {
  constructor(private readonly connections: Connections) {}

  execute({ connectionId }: RejectConnectionCommand) {
    return this.connections.reject(connectionId);
  }
}

@QueryHandler(HiddenCoursesOfQuery)
export class HiddenCoursesOfHandler implements IQueryHandler<HiddenCoursesOfQuery> {
  constructor(private readonly hidden: HiddenCourses) {}

  execute({ userId }: HiddenCoursesOfQuery) {
    return this.hidden.of(userId);
  }
}

@CommandHandler(HideCoursesCommand)
export class HideCoursesHandler implements ICommandHandler<HideCoursesCommand> {
  constructor(private readonly hidden: HiddenCourses) {}

  execute({ userId, courses }: HideCoursesCommand) {
    return this.hidden.hide(userId, courses);
  }
}

@CommandHandler(UnhideCoursesCommand)
export class UnhideCoursesHandler implements ICommandHandler<UnhideCoursesCommand> {
  constructor(private readonly hidden: HiddenCourses) {}

  execute({ userId, courses }: UnhideCoursesCommand) {
    return this.hidden.unhide(userId, courses);
  }
}

// A deleted user's connections go with them, their subscriptions, personal
// connectors and hidden courses too. The bus logs a failure; nothing reads
// a deleted user's connections meanwhile, no session being theirs.
@EventsHandler(UserDeletedEvent)
export class UserDeletedHandler implements IEventHandler<UserDeletedEvent> {
  constructor(
    private readonly connections: Connections,
    private readonly hidden: HiddenCourses,
  ) {}

  async handle({ userId }: UserDeletedEvent) {
    await this.connections.removeAllOf(userId);
    await this.hidden.removeAllOf(userId);
  }
}

const ownConnection = ({ snapshot: s }: Connection) => ({
  id: s.id,
  space: s.space,
});

@QueryHandler(OwnConnectionQuery)
export class OwnConnectionHandler implements IQueryHandler<OwnConnectionQuery> {
  constructor(private readonly own: OwnConnections) {}

  async execute({ userId, connectorId }: OwnConnectionQuery) {
    const found = await this.own.of(userId, connectorId);
    return found && ownConnection(found);
  }
}

@CommandHandler(EnsureOwnConnectionCommand)
export class EnsureOwnConnectionHandler implements ICommandHandler<EnsureOwnConnectionCommand> {
  constructor(private readonly own: OwnConnections) {}

  async execute({ userId, connectorId }: EnsureOwnConnectionCommand) {
    return ownConnection(await this.own.ensure(userId, connectorId));
  }
}
