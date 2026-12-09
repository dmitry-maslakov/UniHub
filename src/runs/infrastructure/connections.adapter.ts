import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { RunGrant } from '@app/connector-kit';
import {
  AccessibleConnectionsQuery,
  ConnectionsOfConnectorQuery,
  ConnectorQuery,
  ConnectorsQuery,
  NoSuchConnectionError,
  PushRunCommand,
  RunConnectionQuery,
} from '../../connections/contracts.js';
import { ConnectionsPort } from '../application/ports.js';

// What runs asks of connections, over the buses
@Injectable()
export class CqrsConnections extends ConnectionsPort {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
  ) {
    super();
  }

  runners() {
    return this.queries.execute(new ConnectorsQuery());
  }

  runner(connectorId: string) {
    return this.queries.execute(new ConnectorQuery(connectorId));
  }

  async connection(connectionId: string) {
    try {
      return await this.queries.execute(new RunConnectionQuery(connectionId));
    } catch (error) {
      if (error instanceof NoSuchConnectionError) return null;
      throw error;
    }
  }

  connectionsOf(connectorId: string) {
    return this.queries.execute(new ConnectionsOfConnectorQuery(connectorId));
  }

  push(connectorId: string, grant: RunGrant) {
    return this.commands.execute(new PushRunCommand(connectorId, grant));
  }

  async readableBy(userId: string) {
    const accessible = await this.queries.execute(
      new AccessibleConnectionsQuery(userId),
    );
    return accessible.map((c) => c.id);
  }
}
