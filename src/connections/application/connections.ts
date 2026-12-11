import { Injectable } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { ConnectionRepository, type Connection } from '../domain/connection.js';
import { ConnectorRepository } from '../domain/connector.js';
import {
  NoSuchConnectionError,
  PerUserConnectorError,
} from '../domain/errors.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import { groupOwner, userOwner } from '../domain/owner.js';
import { SecretsVault, secretsFor } from '../domain/secrets-vault.js';
import { SubscriptionRepository } from '../domain/subscriptions.js';
import { AdminsPort, GroupsPort } from './ports.js';
import { connectionView, type ConnectionView } from './views.js';

// a connection someone reads through, and whether they subscribed to it
export interface Accessible {
  connection: Connection;
  // a group's they subscribed to; their own are never subscribed to
  subscribed: boolean;
}

// Connections as their owners and admins see them: a user's own are
// theirs to change and remove, a group's are admins' (connectors-v3.md,
// §2). Anyone else is told there's no such connection.
@Injectable()
export class Connections {
  constructor(
    private readonly connections: ConnectionRepository,
    private readonly connectors: ConnectorRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly vault: SecretsVault,
    private readonly groups: GroupsPort,
    private readonly admins: AdminsPort,
    private readonly events: EventBus,
  ) {}

  ofUser(userId: string) {
    return this.connections.ofOwner(userOwner(userId));
  }

  ofGroups() {
    return this.connections.ofGroups();
  }

  // What the user reads through: their own and their groups'
  // (connectors-v3.md, §3), as they stand; whether one is read through now
  // (active, not expired) is the connection's to say
  async accessible(userId: string): Promise<Accessible[]> {
    const groups = await this.groups.groupsOf(userId);
    const [connections, subscribed] = await Promise.all([
      this.connections.ofOwners([userOwner(userId), ...groups.map(groupOwner)]),
      this.subscriptions.ofUser(userId),
    ]);
    return connections.map((connection) => ({
      connection,
      subscribed:
        connection.owner.type === 'group' && subscribed.has(connection.id),
    }));
  }

  // The connection, if the one asking may change it: their own, or a
  // group's for an admin. NoSuchConnectionError otherwise
  async changeableBy(actorId: string, id: string) {
    const connection = await this.connections.find(id);
    if (!connection) throw new NoSuchConnectionError(id);
    const { type, id: ownerId } = connection.owner;
    if (
      type === 'user' ? ownerId === actorId : await this.admins.isAdmin(actorId)
    )
      return connection;
    throw new NoSuchConnectionError(id);
  }

  async remove(actorId: string, id: string) {
    await this.removeConnection(await this.changeableBy(actorId, id));
  }

  // Gone with all that hangs off it (links, sets, subscriptions, runs, by
  // the database's cascade), and said so
  async removeConnection(connection: Connection) {
    await this.connections.remove(connection.id);
    this.events.publish(
      new ConnectionRemovedEvent(connection.id, connection.snapshot.space),
    );
  }

  // A deleted user's connections go with them, their subscriptions and
  // personal connectors too
  async removeAllOf(userId: string) {
    for (const connection of await this.ofUser(userId))
      await this.removeConnection(connection);
    await this.subscriptions.removeAllOf(userId);
    await this.connectors.removeOwnedBy(userId);
  }

  // A run now, as the one who may change it asks. A perUser connector's
  // runs are its writes, by the part of the hub that makes them
  // (PerUserConnectorError)
  async requestRun(actorId: string, id: string) {
    const connection = await this.changeableBy(actorId, id);
    const { connectorId } = connection.snapshot;
    if ((await this.connectors.find(connectorId))?.perUser)
      throw new PerUserConnectorError(connectorId);
    this.events.publish(new RunRequestedEvent(connection.id, 'manual'));
  }

  // the user's own as they're shown to them, each saying whether it's a
  // perUser connector's
  async viewsOf(userId: string): Promise<ConnectionView[]> {
    const [connections, connectors] = await Promise.all([
      this.ofUser(userId),
      this.connectors.all(),
    ]);
    const perUser = new Set(
      connectors.filter((c) => c.perUser).map((c) => c.id),
    );
    return connections.map((c) =>
      connectionView(c, perUser.has(c.snapshot.connectorId)),
    );
  }

  // The source refused its credential (a run's Fail(auth)): read through no
  // longer till configured again. NoSuchConnectionError for none
  async reject(id: string) {
    const connection = await this.connections.find(id);
    if (!connection) throw new NoSuchConnectionError(id);
    connection.reject();
    await this.connections.saveStatus(connection);
  }

  // The connection with its secrets open, for a run of it
  async withSecrets(id: string) {
    const connection = await this.connections.find(id);
    if (!connection) throw new NoSuchConnectionError(id);
    const sealed = await this.connections.sealedOf(id);
    const { connectorId, settings } = connection.snapshot;
    const secrets = sealed
      ? secretsFor(
          this.vault.open(sealed, {
            connectionId: id,
            owner: connection.owner,
            connectorId,
          }),
          settings,
        )
      : {};
    return { connection, secrets };
  }
}
