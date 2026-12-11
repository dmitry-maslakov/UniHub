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
import { CoursePlacements } from './course-placements.js';
import { CourseSettings } from './course-settings.js';
import { OwnConnections } from './own-connections.js';
import { groupConnectionsView } from './views.js';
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
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  PushRunCommand,
  RejectConnectionCommand,
  RemoveCoursePlacementCommand,
  ResetCourseModeCommand,
  RunConnectionQuery,
  SetCourseModeCommand,
  SetCoursePlacementCommand,
  type AccessibleConnection,
  type ConnectionSummary,
  type RunConnection,
  type RunConnector,
} from './queries.js';

@QueryHandler(AccessibleConnectionsQuery)
export class AccessibleConnectionsHandler implements IQueryHandler<AccessibleConnectionsQuery> {
  constructor(private readonly connections: Connections) {}

  async execute({ userId }: AccessibleConnectionsQuery) {
    const now = new Date();
    return (await this.connections.accessible(userId)).map(
      (connection): AccessibleConnection => {
        const s = connection.snapshot;
        return {
          id: s.id,
          connectorId: s.connectorId,
          space: s.space,
          ownerType: s.owner.type,
          readable: connection.readableAt(now),
          epoch: s.epoch,
        };
      },
    );
  }
}

@QueryHandler(GroupConnectionsQuery)
export class GroupConnectionsHandler implements IQueryHandler<GroupConnectionsQuery> {
  constructor(private readonly connections: Connections) {}

  async execute({ userId }: GroupConnectionsQuery) {
    return groupConnectionsView(await this.connections.accessible(userId));
  }
}

@QueryHandler(ConnectionsOfUserQuery)
export class ConnectionsOfUserHandler implements IQueryHandler<ConnectionsOfUserQuery> {
  constructor(private readonly connections: Connections) {}

  async execute({ userId }: ConnectionsOfUserQuery) {
    return this.connections.viewsOf(userId);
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

@QueryHandler(CourseSettingsOfQuery)
export class CourseSettingsOfHandler implements IQueryHandler<CourseSettingsOfQuery> {
  constructor(private readonly settings: CourseSettings) {}

  execute({ userId }: CourseSettingsOfQuery) {
    return this.settings.of(userId);
  }
}

@CommandHandler(SetCourseModeCommand)
export class SetCourseModeHandler implements ICommandHandler<SetCourseModeCommand> {
  constructor(private readonly settings: CourseSettings) {}

  execute({ userId, courses, mode }: SetCourseModeCommand) {
    return this.settings.set(userId, courses, mode);
  }
}

@CommandHandler(ResetCourseModeCommand)
export class ResetCourseModeHandler implements ICommandHandler<ResetCourseModeCommand> {
  constructor(private readonly settings: CourseSettings) {}

  execute({ userId, courses }: ResetCourseModeCommand) {
    return this.settings.reset(userId, courses);
  }
}

@QueryHandler(CoursePlacementsOfQuery)
export class CoursePlacementsOfHandler implements IQueryHandler<CoursePlacementsOfQuery> {
  constructor(private readonly placements: CoursePlacements) {}

  execute({ userId }: CoursePlacementsOfQuery) {
    return this.placements.of(userId);
  }
}

@CommandHandler(SetCoursePlacementCommand)
export class SetCoursePlacementHandler implements ICommandHandler<SetCoursePlacementCommand> {
  constructor(private readonly placements: CoursePlacements) {}

  execute({ userId, placement }: SetCoursePlacementCommand) {
    return this.placements.set(userId, placement);
  }
}

@CommandHandler(RemoveCoursePlacementCommand)
export class RemoveCoursePlacementHandler implements ICommandHandler<RemoveCoursePlacementCommand> {
  constructor(private readonly placements: CoursePlacements) {}

  async execute({ userId, top }: RemoveCoursePlacementCommand) {
    return { changed: await this.placements.remove(userId, top) };
  }
}

// A deleted user's connections go with them, their personal connectors,
// course settings and placements too. The bus logs a failure; nothing
// reads a deleted user's connections meanwhile, no session being theirs.
@EventsHandler(UserDeletedEvent)
export class UserDeletedHandler implements IEventHandler<UserDeletedEvent> {
  constructor(
    private readonly connections: Connections,
    private readonly settings: CourseSettings,
    private readonly placements: CoursePlacements,
  ) {}

  async handle({ userId }: UserDeletedEvent) {
    await this.connections.removeAllOf(userId);
    await this.settings.removeAllOf(userId);
    await this.placements.removeAllOf(userId);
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
