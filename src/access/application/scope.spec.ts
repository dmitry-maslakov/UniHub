import { FakeBus } from '../../../test/fake-bus.js';
import {
  CourseRootsQuery,
  GrantSourcesQuery,
  SetsInUseQuery,
  type GrantSource,
  type SetInUse,
} from '../../catalog/contracts.js';
import {
  ALL_GROUP,
  StandingQuery,
  type Standing,
} from '../../identity/contracts.js';
import {
  AccessScopes,
  OwnedConnections,
  UserGroups,
  type ConnectionStanding,
} from './scope.js';

const now = new Date('2026-12-09T12:00:00Z');
const later = new Date('2026-12-10T12:00:00Z');
const earlier = new Date('2026-12-08T12:00:00Z');

type Owned = ConnectionStanding & { owner: string };

const connection = (
  id: string,
  owner: string,
  more: Partial<ConnectionStanding> = {},
): Owned => ({
  id,
  owner,
  ownerType: owner.startsWith('g:') || owner === ALL_GROUP ? 'group' : 'user',
  status: 'active',
  expiresAt: null,
  epoch: 0,
  ...more,
});

// the world, as the ports and the bus answer it
class World {
  standing = new Map<string, Standing>();
  groups = new Map<string, string[]>();
  connections: Owned[] = [];
  subscriptions = new Map<string, string[]>();
  sets: SetInUse[] = [];
  // course id to its top items' ids
  roots = new Map<string, string[]>();
  // top item id to what a grant of it reads through
  grants = new Map<string, GrantSource[]>();

  scopes() {
    const bus = new FakeBus([
      [
        StandingQuery,
        ({ userId }: StandingQuery) =>
          this.standing.get(userId) ?? { kind: 'reader', courses: [] },
      ],
      [
        SetsInUseQuery,
        ({ connectionIds }: SetsInUseQuery) =>
          this.sets.filter((s) => connectionIds.includes(s.connectionId)),
      ],
      [
        CourseRootsQuery,
        ({ courseIds }: CourseRootsQuery) =>
          courseIds.flatMap((id) => this.roots.get(id) ?? []),
      ],
      [
        GrantSourcesQuery,
        ({ rootIds }: GrantSourcesQuery) =>
          rootIds.flatMap((id) => this.grants.get(id) ?? []),
      ],
    ]);
    const groups = new WorldGroups(this);
    const connections = new WorldConnections(this);
    return { scopes: new AccessScopes(bus.queries, groups, connections), bus };
  }

  of(userId: string, at = now) {
    return this.scopes().scopes.of(userId, at);
  }
}

const standingOf = ({
  id,
  ownerType,
  status,
  expiresAt,
  epoch,
}: Owned): ConnectionStanding => ({ id, ownerType, status, expiresAt, epoch });

class WorldGroups extends UserGroups {
  constructor(private readonly world: World) {
    super();
  }

  // as the Prisma adapter answers: members' groups, never everyone's
  async groupIdsOf(userId: string) {
    return this.world.groups.get(userId) ?? [];
  }
}

class WorldConnections extends OwnedConnections {
  constructor(private readonly world: World) {
    super();
  }

  async ownedBy({
    userId,
    groupIds,
  }: {
    userId: string;
    groupIds: readonly string[];
  }) {
    return this.world.connections
      .filter((c) => c.owner === userId || groupIds.includes(c.owner))
      .map(standingOf);
  }

  async standingsOf(ids: readonly string[]) {
    return this.world.connections
      .filter((c) => ids.includes(c.id))
      .map(standingOf);
  }

  async subscribedBy(userId: string) {
    return this.world.subscriptions.get(userId) ?? [];
  }
}

describe('AccessScope', () => {
  let world: World;
  beforeEach(() => {
    world = new World();
    world.groups.set('ana', ['g:ftn']);
    world.connections = [
      connection('ana-canvas', 'ana'),
      connection('bo-canvas', 'bo'),
      connection('ftn-wiki', 'g:ftn'),
      connection('math-wiki', 'g:math'),
    ];
  });

  it("reads her own connections and her groups', no one else's", async () => {
    const scope = await world.of('ana');
    expect(scope.connectionIds).toEqual(['ana-canvas', 'ftn-wiki']);
    expect(scope.links()).toEqual({
      all: false,
      connectionIds: ['ana-canvas', 'ftn-wiki'],
      setIds: [],
      grantRoots: [],
      at: now,
    });
  });

  it("prefers her own links, then those subscribed to, then her groups' others, each with its sets", async () => {
    world.groups.set('ana', ['g:ftn', 'g:math']);
    world.subscriptions.set('ana', ['math-wiki']);
    world.sets = [
      { connectionId: 'ana-canvas', setId: 'own-commit' },
      { connectionId: 'ftn-wiki', setId: 'ftn-commit' },
    ];
    const scope = await world.of('ana');
    expect(scope.preference()).toEqual([
      { connectionIds: ['ana-canvas'], setIds: ['own-commit'] },
      { connectionIds: ['math-wiki'], setIds: [] },
      { connectionIds: ['ftn-wiki'], setIds: ['ftn-commit'] },
    ]);
    expect(scope.reader()).toEqual({
      scope: scope.links(),
      prefer: scope.preference(),
    });
  });

  it('prefers nothing for a banned user, nor a connection she no longer reads', async () => {
    world.connections[0] = connection('ana-canvas', 'ana', {
      status: 'rejected',
    });
    expect((await world.of('ana')).preference()[0]).toEqual({
      connectionIds: [],
      setIds: [],
    });
    world.standing.set('ana', { kind: 'banned' });
    expect((await world.of('ana')).preference()).toEqual([]);
  });

  it('reads the sets her connections use, not those of others', async () => {
    world.sets = [
      { connectionId: 'ftn-wiki', setId: 'commit-1' },
      { connectionId: 'math-wiki', setId: 'commit-2' },
    ];
    expect((await world.of('ana')).setIds).toEqual(['commit-1']);
  });

  it('reads nothing through a subscription to a connection she cannot read', async () => {
    world.subscriptions.set('ana', ['math-wiki', 'ftn-wiki']);
    const scope = await world.of('ana');
    expect(scope.connectionIds).not.toContain('math-wiki');
    expect(scope.subscribedOrOwn).toEqual(['ana-canvas', 'ftn-wiki']);
  });

  it('searches by default her own and what she subscribed to, never more than she reads', async () => {
    world.groups.set('ana', ['g:ftn', 'g:math']);
    world.subscriptions.set('ana', ['ftn-wiki']);
    world.sets = [
      { connectionId: 'ftn-wiki', setId: 'commit-1' },
      { connectionId: 'math-wiki', setId: 'commit-2' },
    ];
    const scope = await world.of('ana');
    expect(scope.connectionIds).toEqual([
      'ana-canvas',
      'ftn-wiki',
      'math-wiki',
    ]);
    expect(scope.searchedByDefault()).toMatchObject({
      connectionIds: ['ana-canvas', 'ftn-wiki'],
      setIds: ['commit-1'],
    });
  });

  it("takes the top items of the courses granted her, for groups' connections to grant", async () => {
    world.standing.set('ana', { kind: 'reader', courses: ['os'] });
    world.roots.set('os', ['os-2025', 'os-2026']);
    const scope = await world.of('ana');
    expect(scope.links()).toMatchObject({ grantRoots: ['os-2025', 'os-2026'] });
    // a grant isn't a subscription, but a search covers it by default too
    expect(scope.searchedByDefault()).toMatchObject({
      grantRoots: ['os-2025', 'os-2026'],
    });
  });

  it('asks for no top items when nothing is granted', async () => {
    const { scopes, bus } = world.scopes();
    await scopes.of('ana', now);
    expect(bus.sent.some((q) => q instanceof CourseRootsQuery)).toBe(false);
  });

  it('reads nothing while banned, and asks nothing more', async () => {
    world.standing.set('ana', { kind: 'banned' });
    world.subscriptions.set('ana', ['ftn-wiki']);
    const { scopes, bus } = world.scopes();
    const scope = await scopes.of('ana', now);
    expect(scope.readsNothing).toBe(true);
    for (const links of [scope.links(), scope.searchedByDefault()])
      expect(links).toEqual({
        all: false,
        connectionIds: [],
        setIds: [],
        grantRoots: [],
        at: now,
      });
    expect(bus.sent).toHaveLength(1);
  });

  it("reads everything but other users' own connections as an admin, and searches by default her own and subscriptions", async () => {
    world.standing.set('ana', { kind: 'admin' });
    world.subscriptions.set('ana', ['math-wiki']);
    world.sets = [{ connectionId: 'math-wiki', setId: 'commit-2' }];
    const scope = await world.of('ana');
    expect(scope.links()).toEqual({ all: true, viewer: 'ana' });
    expect(scope.fingerprint(scope.links())).toBe('all:ana');
    expect(scope.readsNothing).toBe(false);
    expect(scope.searchedByDefault()).toMatchObject({
      connectionIds: ['ana-canvas', 'math-wiki'],
      setIds: ['commit-2'],
    });
  });

  it('reads nothing through a rejected or turned off connection', async () => {
    world.connections = [
      connection('ana-canvas', 'ana', { status: 'rejected' }),
      connection('ftn-wiki', 'g:ftn', { status: 'disabled' }),
    ];
    world.subscriptions.set('ana', ['ftn-wiki']);
    world.sets = [{ connectionId: 'ftn-wiki', setId: 'commit-1' }];
    const scope = await world.of('ana');
    expect(scope.connectionIds).toEqual([]);
    expect(scope.setIds).toEqual([]);
    expect(scope.subscribedOrOwn).toEqual([]);
    expect(scope.readsNothing).toBe(true);
  });

  it('reads through a connection until its credential expires', async () => {
    world.connections = [connection('ana-canvas', 'ana', { expiresAt: later })];
    expect((await world.of('ana', now)).connectionIds).toEqual(['ana-canvas']);
    expect((await world.of('ana', later)).connectionIds).toEqual([]);
    world.connections = [
      connection('ana-canvas', 'ana', { expiresAt: earlier }),
    ];
    expect((await world.of('ana', now)).connectionIds).toEqual([]);
  });

  it('reads the connections of the group of everyone, which has no members to list', async () => {
    world.connections.push(connection('site', ALL_GROUP));
    expect((await world.of('bo')).connectionIds).toEqual(['bo-canvas', 'site']);
    expect((await world.of('ana')).connectionIds).toContain('site');
  });

  it('counts joining or leaving a group from the next scope on', async () => {
    world.groups.set('ana', []);
    expect((await world.of('ana')).connectionIds).toEqual(['ana-canvas']);
    world.groups.set('ana', ['g:math']);
    expect((await world.of('ana')).connectionIds).toEqual([
      'ana-canvas',
      'math-wiki',
    ]);
  });
});

describe('AccessScope.fingerprint', () => {
  const fingerprintOf = async (world: World) => {
    const scope = await world.of('ana');
    return scope.fingerprint(scope.links());
  };

  it('is the same for the same reads, and changes with any change to them', async () => {
    const world = new World();
    world.groups.set('ana', ['g:ftn']);
    world.connections = [
      connection('ana-canvas', 'ana'),
      connection('ftn-wiki', 'g:ftn'),
    ];
    const first = await fingerprintOf(world);
    expect(await fingerprintOf(world)).toBe(first);

    const seen = new Set([first]);
    const changes = [
      // a group left
      () => world.groups.set('ana', []),
      // an epoch up
      () => {
        world.connections[0] = connection('ana-canvas', 'ana', { epoch: 1 });
      },
      // a set replaced
      () => {
        world.sets = [{ connectionId: 'ana-canvas', setId: 'commit-3' }];
      },
      // a course granted
      () => {
        world.standing.set('ana', { kind: 'reader', courses: ['os'] });
        world.roots.set('os', ['os-2026']);
      },
    ];
    for (const change of changes) {
      change();
      const next = await fingerprintOf(world);
      expect(seen.has(next)).toBe(false);
      seen.add(next);
    }
  });

  // a reader with a grant alone reads through other groups' connections:
  // their standing is part of what she reads, as much as her own
  it("changes with the groups' connections a grant reads through", async () => {
    const world = new World();
    world.standing.set('ana', { kind: 'reader', courses: ['os'] });
    world.roots.set('os', ['os-2026']);
    world.connections = [
      connection('math-wiki', 'g:math'),
      connection('ftn-site', 'g:ftn'),
    ];
    world.grants.set('os-2026', [
      { connectionId: 'math-wiki', setId: null },
      { connectionId: 'ftn-site', setId: 'commit-1' },
    ]);
    const scope = await world.of('ana');
    expect(scope.connectionIds).toEqual([]);
    const first = scope.fingerprint(scope.links());
    expect(await fingerprintOf(world)).toBe(first);

    const seen = new Set([first]);
    const changes = [
      // its epoch up (links closed by a Complete, a set replaced)
      () => {
        world.connections[0] = connection('math-wiki', 'g:math', { epoch: 1 });
      },
      // rejected
      () => {
        world.connections[1] = connection('ftn-site', 'g:ftn', {
          status: 'rejected',
        });
      },
      // its credential expired
      () => {
        world.connections[0] = connection('math-wiki', 'g:math', {
          epoch: 1,
          expiresAt: earlier,
        });
      },
    ];
    for (const change of changes) {
      change();
      const next = await fingerprintOf(world);
      expect(seen.has(next)).toBe(false);
      seen.add(next);
    }
  });

  it("changes with an admin's subscriptions, in what a search covers by default", async () => {
    const world = new World();
    world.standing.set('ana', { kind: 'admin' });
    world.subscriptions.set('ana', ['math-wiki']);
    world.connections = [connection('math-wiki', 'g:math')];
    const keyOf = async () => {
      const scope = await world.of('ana');
      return scope.fingerprint(scope.searchedByDefault());
    };
    const first = await keyOf();
    world.connections = [connection('math-wiki', 'g:math', { epoch: 1 })];
    const bumped = await keyOf();
    expect(bumped).not.toBe(first);
    world.connections = [
      connection('math-wiki', 'g:math', { epoch: 1, status: 'rejected' }),
    ];
    expect(await keyOf()).not.toBe(bumped);
  });
});
