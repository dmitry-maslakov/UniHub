import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ConnectionTopItemsQuery } from '../../catalog/contracts.js';
import {
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  NoSuchConnectionError,
  ResetCourseModeCommand,
  SetCourseModeCommand,
  type CourseKey,
  type CourseMode,
  type GroupConnectionView,
} from '../../connections/contracts.js';
import { AccessScopes } from './scope.js';

export interface SubscriptionView extends GroupConnectionView {
  // some top item the user reads through it, each on My courses or set to
  // the background (subscribed, some hidden)
  subscribed: boolean;
}

const keyOf = ({ space, key }: CourseKey) => JSON.stringify([space, key]);

// What the old clients' subscribing means on modes (README, Course modes):
// subscribing sets `main` the top items read through the connection that
// have no setting of the user's, unsubscribing takes back those set
// `main`, and a connection is subscribed to while each of its top items is
// `main` or set to the background (hidden over a subscription). What the
// user set otherwise stays as they set it
export const subscription = {
  subscribed: (modes: readonly (CourseMode | null)[]) =>
    modes.length > 0 &&
    modes.every((mode) => mode === 'main' || mode === 'background'),
  toSet: (mode: CourseMode | null) => mode === null,
  toReset: (mode: CourseMode | null) => mode === 'main',
};

// The old clients' subscriptions to their groups' connections, till
// they're gone (README, Course modes), over the top items the user reads
// through each (its links' and its sets'). A course the source makes later
// is in the background, as any other group's. Only a connection of one of
// the user's groups is any of theirs.
@Injectable()
export class ConnectionModes {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
    private readonly scopes: AccessScopes,
  ) {}

  async subscriptions(userId: string): Promise<SubscriptionView[]> {
    const { connections, tops } = await this.read(userId);
    return connections.map((connection) => ({
      ...connection,
      subscribed: subscription.subscribed(
        tops
          .filter(({ connectionId }) => connectionId === connection.id)
          .map(({ mode }) => mode),
      ),
    }));
  }

  // NoSuchConnectionError for one of none of the user's groups
  async subscribe(userId: string, connectionId: string) {
    const tops = await this.topsOf(userId, connectionId);
    if (!tops) throw new NoSuchConnectionError(connectionId);
    await this.commands.execute(
      new SetCourseModeCommand(
        userId,
        tops.filter(({ mode }) => subscription.toSet(mode)).map(courseKey),
        'main',
      ),
    );
  }

  // none to take back is as good as taken back
  async unsubscribe(userId: string, connectionId: string) {
    const tops = await this.topsOf(userId, connectionId);
    if (tops)
      await this.commands.execute(
        new ResetCourseModeCommand(
          userId,
          tops.filter(({ mode }) => subscription.toReset(mode)).map(courseKey),
        ),
      );
  }

  // the top items of one of the user's groups' connections, null for a
  // connection of none of their groups
  private async topsOf(userId: string, connectionId: string) {
    const { connections, tops } = await this.read(userId);
    return connections.some(({ id }) => id === connectionId)
      ? tops.filter((top) => top.connectionId === connectionId)
      : null;
  }

  // the user's groups' connections, and the top items of those they read
  // through now, each with its setting, asked at once
  private async read(userId: string) {
    const [connections, scope, settings] = await Promise.all([
      this.queries.execute(new GroupConnectionsQuery(userId)),
      this.scopes.of(userId),
      this.queries.execute(new CourseSettingsOfQuery(userId)),
    ]);
    const read = new Set(scope.connectionIds);
    const items = await this.queries.execute(
      new ConnectionTopItemsQuery(
        connections.map(({ id }) => id).filter((id) => read.has(id)),
      ),
    );
    const modes = new Map(settings.map((s) => [keyOf(s), s.mode]));
    return {
      connections,
      tops: items.map((top) => ({
        ...top,
        mode: modes.get(keyOf(top)) ?? null,
      })),
    };
  }
}

const courseKey = ({ space, key }: CourseKey): CourseKey => ({ space, key });
