import { FakeBus } from '../../../test/fake-bus.js';
import { ListCoursesQuery, SetsInUseQuery } from '../../catalog/contracts.js';
import {
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  NoSuchConnectionError,
  ResetCourseModeCommand,
  SetCourseModeCommand,
  type CourseSetting,
} from '../../connections/contracts.js';
import { StandingQuery } from '../../identity/contracts.js';
import { courseOf, topItem } from './access.fakes.js';
import { ConnectionModes } from './connection-modes.js';
import { AccessScopes, OwnedConnections, UserGroups } from './scope.js';

// ana is in group ftn, whose wiki she reads two top items through (one of
// its own links, one of the set it uses); math's wiki is no group's of hers
function world(settings: CourseSetting[] = []) {
  const bus = new FakeBus([
    [StandingQuery, () => ({ kind: 'reader', courses: [] })],
    [SetsInUseQuery, () => [{ connectionId: 'ftn-wiki', setId: 'commit' }]],
    [
      GroupConnectionsQuery,
      () => [
        {
          id: 'ftn-wiki',
          connector: 'pmwiki',
          kind: 'wiki',
          label: 'FTN',
          status: 'active',
        },
      ],
    ],
    [CourseSettingsOfQuery, () => settings],
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        !reader.scope.all &&
        reader.scope.connectionIds.includes('ftn-wiki') &&
        reader.scope.setIds.includes('commit')
          ? [courseOf('t~a', [topItem('a')]), courseOf('t~b', [topItem('b')])]
          : [],
    ],
  ]);
  const scopes = new AccessScopes(
    bus.queries,
    new (class extends UserGroups {
      async groupIdsOf() {
        return ['ftn'];
      }
    })(),
    new (class extends OwnedConnections {
      async ownedBy() {
        return [
          {
            id: 'ftn-wiki',
            ownerType: 'group' as const,
            status: 'active' as const,
            expiresAt: null,
            epoch: 0,
          },
        ];
      }
      async standingsOf() {
        return [];
      }
    })(),
  );
  return { bus, modes: new ConnectionModes(bus.queries, bus.commands, scopes) };
}

const keyOf = (id: string) => ({
  space: 'canvas',
  key: `canvas.example/course:${id}`,
});
const tops = [keyOf('a'), keyOf('b')];

const writes = (bus: FakeBus) =>
  bus.sent.filter(
    (m) =>
      m instanceof SetCourseModeCommand || m instanceof ResetCourseModeCommand,
  );

describe('ConnectionModes', () => {
  it("sets on My courses the top items she reads through her group's connection, and takes them back", async () => {
    const { bus, modes } = world();
    await modes.subscribe('ana', 'ftn-wiki');
    await modes.unsubscribe('ana', 'ftn-wiki');
    expect(writes(bus)).toEqual([
      new SetCourseModeCommand('ana', tops, 'main'),
      new ResetCourseModeCommand('ana', tops),
    ]);
  });

  it("subscribes to none of another's group's connections, and unsubscribes from it as a no-op", async () => {
    const { bus, modes } = world();
    await expect(modes.subscribe('ana', 'math-wiki')).rejects.toBeInstanceOf(
      NoSuchConnectionError,
    );
    await modes.unsubscribe('ana', 'math-wiki');
    expect(writes(bus)).toEqual([]);
  });

  it('lists a connection as subscribed to while every top item of it is set on My courses', async () => {
    const listed = async (settings: CourseSetting[]) =>
      (await world(settings).modes.subscriptions('ana')).map(
        ({ id, subscribed }) => [id, subscribed],
      );
    expect(await listed([])).toEqual([['ftn-wiki', false]]);
    expect(await listed([{ ...keyOf('a'), mode: 'main' }])).toEqual([
      ['ftn-wiki', false],
    ]);
    expect(
      await listed([
        { ...keyOf('a'), mode: 'main' },
        { ...keyOf('b'), mode: 'main' },
      ]),
    ).toEqual([['ftn-wiki', true]]);
    expect(
      await listed([
        { ...keyOf('a'), mode: 'main' },
        { ...keyOf('b'), mode: 'search' },
      ]),
    ).toEqual([['ftn-wiki', false]]);
  });
});
