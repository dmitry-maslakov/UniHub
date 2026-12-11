import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ListCoursesQuery } from '../../catalog/contracts.js';
import {
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  NoSuchConnectionError,
  ResetCourseModeCommand,
  SetCourseModeCommand,
  type CourseKey,
  type GroupConnectionView,
} from '../../connections/contracts.js';
import { AccessScopes, type AccessScope } from './scope.js';

export interface SubscriptionView extends GroupConnectionView {
  // every top item of it the user reads through it is set on My courses
  subscribed: boolean;
}

const keyOf = ({ space, key }: CourseKey) => JSON.stringify([space, key]);

// The old clients' subscriptions to their groups' connections, till
// they're gone (README, Course modes): subscribing sets the top items the
// user reads through the connection (its links' and its sets') on My
// courses, unsubscribing takes them back to the default. A course the
// source makes later is in the background, as any other group's. Only a
// connection of one of the user's groups is any of theirs.
@Injectable()
export class ConnectionModes {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
    private readonly scopes: AccessScopes,
  ) {}

  async subscriptions(userId: string): Promise<SubscriptionView[]> {
    const [connections, scope, settings] = await Promise.all([
      this.queries.execute(new GroupConnectionsQuery(userId)),
      this.scopes.of(userId),
      this.queries.execute(new CourseSettingsOfQuery(userId)),
    ]);
    const main = new Set(
      settings.filter(({ mode }) => mode === 'main').map(keyOf),
    );
    return Promise.all(
      connections.map(async (connection) => {
        const tops = await this.topsThrough(scope, connection.id);
        return {
          ...connection,
          subscribed:
            tops.length > 0 && tops.every((top) => main.has(keyOf(top))),
        };
      }),
    );
  }

  // NoSuchConnectionError for one of none of the user's groups
  async subscribe(userId: string, connectionId: string) {
    const tops = await this.topsOf(userId, connectionId);
    if (!tops) throw new NoSuchConnectionError(connectionId);
    await this.commands.execute(new SetCourseModeCommand(userId, tops, 'main'));
  }

  // none to take back is as good as taken back
  async unsubscribe(userId: string, connectionId: string) {
    const tops = await this.topsOf(userId, connectionId);
    if (tops)
      await this.commands.execute(new ResetCourseModeCommand(userId, tops));
  }

  // the top items the user reads through one of their groups' connections,
  // null for a connection of none of their groups
  private async topsOf(userId: string, connectionId: string) {
    const [connections, scope] = await Promise.all([
      this.queries.execute(new GroupConnectionsQuery(userId)),
      this.scopes.of(userId),
    ]);
    return connections.some(({ id }) => id === connectionId)
      ? this.topsThrough(scope, connectionId)
      : null;
  }

  private async topsThrough(
    scope: AccessScope,
    connectionId: string,
  ): Promise<CourseKey[]> {
    const courses = await this.queries.execute(
      new ListCoursesQuery({ scope: scope.through(connectionId), prefer: [] }),
    );
    return courses.flatMap(({ tops }) =>
      tops.map(({ space, key }) => ({ space, key })),
    );
  }
}
