import { Injectable } from '@nestjs/common';
import {
  ConnectorRepository,
  type ConnectorEntry,
} from '../domain/connector.js';
import { ConnectionRepository } from '../domain/connection.js';
import { secretsFor, SecretsVault } from '../domain/secrets-vault.js';
import { Connections } from './connections.js';
import type {
  AccessibleConnection,
  ConnectionSummary,
  RunConnection,
  RunConnector,
} from './queries.js';

const runConnector = (c: ConnectorEntry): RunConnector => ({
  id: c.id,
  transport: c.transport,
  trusted: c.trust === 'trusted',
  manifest: c.manifest,
});

// What runs and access read of connections and their connectors, in
// shapes of their own (queries.ts)
@Injectable()
export class ConnectionReads {
  constructor(
    private readonly connections: Connections,
    private readonly repository: ConnectionRepository,
    private readonly connectors: ConnectorRepository,
    private readonly vault: SecretsVault,
  ) {}

  async runners() {
    return (await this.connectors.all()).map(runConnector);
  }

  // null for no connector of that name
  async runner(connectorId: string) {
    const found = await this.connectors.find(connectorId);
    return found && runConnector(found);
  }

  // a connection as a run gets it, its secrets open; null for none
  async connection(connectionId: string): Promise<RunConnection | null> {
    const connection = await this.repository.find(connectionId);
    if (!connection) return null;
    const s = connection.snapshot;
    const [sealed, state, connector] = await Promise.all([
      this.repository.sealedOf(connectionId),
      this.repository.stateOf(connectionId),
      this.connectors.find(s.connectorId),
    ]);
    const secrets = sealed
      ? secretsFor(
          this.vault.open(sealed, {
            connectionId,
            owner: connection.owner,
            connectorId: s.connectorId,
          }),
          s.settings,
        )
      : {};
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

  // a connector's connections, as the connector may see them
  async connectionsOf(connectorId: string) {
    return (await this.repository.ofConnector(connectorId)).map(
      ({ snapshot: s }): ConnectionSummary => ({
        id: s.id,
        kind: s.kind,
        settings: s.settings,
        status: s.status,
      }),
    );
  }

  // the user's own connections and their groups' (connectors-v3.md, §3)
  async accessible(userId: string) {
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

  async readableBy(userId: string) {
    return (await this.accessible(userId)).map((c) => c.id);
  }
}
