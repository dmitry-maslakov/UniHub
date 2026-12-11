import { FakeBus } from '../../../test/fake-bus.js';
import {
  ConnectionTopItemsQuery,
  SetsInUseQuery,
} from '../../catalog/contracts.js';
import {
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  NoSuchConnectionError,
  ResetCourseModeCommand,
  SetCourseModeCommand,
  type CourseSetting,
} from '../../connections/contracts.js';
import { StandingQuery } from '../../identity/contracts.js';
import { ConnectionModes, subscription } from './connection-modes.js';
import { AccessScopes, OwnedConnections, UserGroups } from './scope.js';

const wiki = (id: string) => ({
  id,
  connector: 'pmwiki',
  kind: 'wiki',
  label: id,
  status: 'active' as const,
});
const top = (connectionId: string, key: string) => ({
  connectionId,
  space: 'pmwiki',
  key,
});
const set = (key: string, mode: CourseSetting['mode']): CourseSetting => ({
  space: 'pmwiki',
  key,
  mode,
});

// ana is in ftn and math: she reads through ftn's wiki (top items a and
// b) and math's (c); ftn's site is rejected, so read through by nobody
function world(settings: CourseSetting[] = []) {
  const bus = new FakeBus([
    [StandingQuery, () => ({ kind: 'reader', courses: [] })],
    [SetsInUseQuery, () => []],
    [
      GroupConnectionsQuery,
      () => [wiki('ftn-wiki'), wiki('math-wiki'), wiki('ftn-site')],
    ],
    [CourseSettingsOfQuery, () => settings],
    [
      ConnectionTopItemsQuery,
      ({ connectionIds }: ConnectionTopItemsQuery) =>
        [
          top('ftn-wiki', 'a'),
          top('ftn-wiki', 'b'),
          top('math-wiki', 'c'),
          top('ftn-site', 'd'),
        ].filter(({ connectionId }) => connectionIds.includes(connectionId)),
    ],
  ]);
  const standing = (id: string, status: 'active' | 'rejected') => ({
    id,
    ownerType: 'group' as const,
    status,
    expiresAt: null,
    epoch: 0,
  });
  const scopes = new AccessScopes(
    bus.queries,
    new (class extends UserGroups {
      async groupIdsOf() {
        return ['ftn', 'math'];
      }
    })(),
    new (class extends OwnedConnections {
      async ownedBy() {
        return [
          standing('ftn-wiki', 'active'),
          standing('math-wiki', 'active'),
          standing('ftn-site', 'rejected'),
        ];
      }
      async standingsOf() {
        return [];
      }
    })(),
  );
  return { bus, modes: new ConnectionModes(bus.queries, bus.commands, scopes) };
}

const key = (k: string) => ({ space: 'pmwiki', key: k });
const writes = (bus: FakeBus) =>
  bus.sent.filter(
    (m) =>
      m instanceof SetCourseModeCommand || m instanceof ResetCourseModeCommand,
  );

describe('subscription', () => {
  it('is to a connection whose every top item is main or set to the background, some at all', () => {
    expect(subscription.subscribed([])).toBe(false);
    expect(subscription.subscribed(['main', 'background'])).toBe(true);
    expect(subscription.subscribed(['main', null])).toBe(false);
    expect(subscription.subscribed(['main', 'search'])).toBe(false);
  });

  it('sets only top items set by nothing, and takes back only those set main', () => {
    expect(
      (['main', 'search', 'background', null] as const).map(subscription.toSet),
    ).toEqual([false, false, false, true]);
    expect(
      (['main', 'search', 'background', null] as const).map(
        subscription.toReset,
      ),
    ).toEqual([true, false, false, false]);
  });
});

describe('ConnectionModes', () => {
  it("sets main the top items of her group's connection she set nothing of, and takes back those main", async () => {
    const { bus, modes } = world([set('b', 'background')]);
    await modes.subscribe('ana', 'ftn-wiki');
    expect(writes(bus)).toEqual([
      new SetCourseModeCommand('ana', [key('a')], 'main'),
    ]);

    const after = world([set('a', 'main'), set('b', 'search')]);
    await after.modes.unsubscribe('ana', 'ftn-wiki');
    expect(writes(after.bus)).toEqual([
      new ResetCourseModeCommand('ana', [key('a')]),
    ]);
  });

  it("subscribes to no other group's connection, and unsubscribes from it as a no-op", async () => {
    const { bus, modes } = world();
    await expect(modes.subscribe('ana', 'cs-wiki')).rejects.toBeInstanceOf(
      NoSuchConnectionError,
    );
    await modes.unsubscribe('ana', 'cs-wiki');
    expect(writes(bus)).toEqual([]);
  });

  it("lists her groups' connections, asking for the top items of those she reads through at once", async () => {
    const { bus, modes } = world([
      set('a', 'main'),
      set('b', 'background'),
      set('c', 'search'),
    ]);
    expect(
      (await modes.subscriptions('ana')).map(({ id, subscribed }) => [
        id,
        subscribed,
      ]),
    ).toEqual([
      ['ftn-wiki', true],
      ['math-wiki', false],
      ['ftn-site', false],
    ]);
    expect(
      bus.sent.filter((m) => m instanceof ConnectionTopItemsQuery),
    ).toEqual([new ConnectionTopItemsQuery(['ftn-wiki', 'math-wiki'])]);
  });
});
