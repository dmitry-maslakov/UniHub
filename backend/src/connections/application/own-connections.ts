import { Injectable } from '@nestjs/common';
import { ConnectionRepository, type Connection } from '../domain/connection.js';
import {
  ConnectionExistsError,
  NoSuchConnectorError,
  OnePerOwnerError,
} from '../domain/errors.js';
import { userOwner } from '../domain/owner.js';
import { Configure } from './configure.js';
import { Connectors } from './connectors.js';
import type { OwnConnection } from './queries.js';

const ownConnection = ({ snapshot: s }: Connection): OwnConnection => ({
  id: s.id,
  space: s.space,
});

// A user's one connection of a perUser connector (connectors-v3.md, §5),
// for a part of the hub that writes to it for them (uploads): found, or
// made on first use as Configure makes any, with no answers. Two first
// uses at once make one connection: the connector settles an identity,
// and the database keeps one per connector, owner and identity, so the
// second's save is refused (ConnectionExistsError) and it finds the
// first's. Configure's own check of one per user isn't enough here (it
// checks, then saves): a connector made this way names an identity.
@Injectable()
export class OwnConnections {
  constructor(
    private readonly connections: ConnectionRepository,
    private readonly connectors: Connectors,
    private readonly configure: Configure,
  ) {}

  // the user's connection of the connector, null for none yet
  async of(userId: string, connectorId: string) {
    const found = (await this.connections.ofOwner(userOwner(userId))).find(
      (c) => c.snapshot.connectorId === connectorId,
    );
    return found ? ownConnection(found) : null;
  }

  // The same, made when there's none. NoSuchConnectorError for a connector
  // that isn't perUser
  async ensure(userId: string, connectorId: string): Promise<OwnConnection> {
    const found = await this.of(userId, connectorId);
    if (found) return found;
    const connector = await this.connectors.get(connectorId);
    const kind = connector.manifest?.kinds[0];
    if (!connector.perUser || !kind)
      throw new NoSuchConnectorError(connectorId);
    try {
      return ownConnection(
        await this.configure.perUser(userId, connector, kind.id),
      );
    } catch (error) {
      // made meanwhile, by a first use at the same time
      if (
        error instanceof ConnectionExistsError ||
        error instanceof OnePerOwnerError
      ) {
        const made = await this.of(userId, connectorId);
        if (made) return made;
      }
      throw error;
    }
  }
}
