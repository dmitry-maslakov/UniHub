import { Injectable } from '@nestjs/common';
import { ConnectionRepository } from '../domain/connection.js';
import { NoSuchConnectionError } from '../domain/errors.js';
import { SubscriptionRepository } from '../domain/subscriptions.js';
import { GroupsPort } from './ports.js';

// A user subscribes to a group's connection they read through (a wiki): a
// search covers it by default. Subscribing gives no access
// (connectors-v3.md, §3), so only one of the user's groups' may be
// subscribed to; any other is no such connection to them.
@Injectable()
export class Subscriptions {
  constructor(
    private readonly connections: ConnectionRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly groups: GroupsPort,
  ) {}

  async subscribe(userId: string, connectionId: string) {
    const connection = await this.connections.find(connectionId);
    const { type, id } = connection?.owner ?? {};
    if (
      !connection ||
      type !== 'group' ||
      !(await this.groups.groupsOf(userId)).includes(id!)
    )
      throw new NoSuchConnectionError(connectionId);
    await this.subscriptions.add(userId, connectionId);
  }

  // none to drop is as good as dropped
  unsubscribe(userId: string, connectionId: string) {
    return this.subscriptions.remove(userId, connectionId);
  }
}
