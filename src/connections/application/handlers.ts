import {
  CommandHandler,
  EventsHandler,
  QueryHandler,
  type ICommandHandler,
  type IEventHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { UserDeletedEvent } from '../../identity/contracts.js';
import { ConnectorRepository } from '../domain/connector.js';
import { ConnectorKeys } from './keys.js';
import { Connections } from './connections.js';
import { Connectors } from './connectors.js';
import {
  AccessibleConnectionsQuery,
  AnnounceManifestCommand,
  ConnectionsOfUserQuery,
  ConnectorOfKeyQuery,
  RejectConnectionCommand,
  RunConnectionQuery,
  type AccessibleConnection,
  type RunConnection,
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
  ) {}

  async execute({ connectionId }: RunConnectionQuery): Promise<RunConnection> {
    const { connection, secrets } =
      await this.connections.withSecrets(connectionId);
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
    };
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

// A deleted user's connections go with them, their subscriptions and
// personal connectors too. The bus logs a failure; nothing reads a deleted
// user's connections meanwhile, no session being theirs.
@EventsHandler(UserDeletedEvent)
export class UserDeletedHandler implements IEventHandler<UserDeletedEvent> {
  constructor(private readonly connections: Connections) {}

  handle({ userId }: UserDeletedEvent) {
    return this.connections.removeAllOf(userId);
  }
}
