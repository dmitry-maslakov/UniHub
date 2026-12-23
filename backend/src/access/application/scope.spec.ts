import type { AccessReads, SetInUse } from '../../catalog/contracts.js';
import {
  ALL_GROUP,
  type Groups,
  type Standing,
  type Standings,
} from '../../identity/contracts.js';
import {
  AccessScopes,
  OwnedConnections,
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

// the world, as identity, catalog and the port answer it
class World {
  standing = new Map<string, Standing>();
  groups = new Map<string, string[]>();
  connections: Owned[] = [];
  sets: SetInUse[] = [];

  scopes() {
    const asked: string[] = [];
    const standings = {
      of: async (userId: string) => {
        asked.push('standing');
        return this.standing.get(userId) ?? { kind: 'reader' };
      },
    };
    // members' groups, never everyone's
    const groups = {
      of: async (userId: string) => {
        asked.push('groups');
        return this.groups.get(userId) ?? [];
      },
    };
    const reads = {
      setsInUse: async (connectionIds: readonly string[]) => {
        asked.push('sets');
        return this.sets.filter((s) => connectionIds.includes(s.connectionId));
      },
    };
    const connections = new WorldConnections(this);
    return {
      scopes: new AccessScopes(
        standings as Standings,
        groups as unknown as Groups,
        reads as AccessReads,
        connections,
      ),
      asked,
    };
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
    });
  });

  it("prefers her own links, then her groups', each with its sets", async () => {
    world.groups.set('ana', ['g:ftn', 'g:math']);
    world.sets = [
      { connectionId: 'ana-canvas', setId: 'own-commit' },
      { connectionId: 'ftn-wiki', setId: 'ftn-commit' },
    ];
    const scope = await world.of('ana');
    expect(scope.preference()).toEqual([
      { connectionIds: ['ana-canvas'], setIds: ['own-commit'] },
      { connectionIds: ['ftn-wiki', 'math-wiki'], setIds: ['ftn-commit'] },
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

  it('reads nothing while banned, and asks nothing more', async () => {
    world.standing.set('ana', { kind: 'banned' });
    const { scopes, asked } = world.scopes();
    const scope = await scopes.of('ana', now);
    expect(scope.readsNothing).toBe(true);
    for (const links of [scope.links()])
      expect(links).toEqual({ all: false, connectionIds: [], setIds: [] });
    expect(asked).toEqual(['standing']);
  });

  it("reads everything but other users' own connections as an admin", async () => {
    world.standing.set('ana', { kind: 'admin' });
    const scope = await world.of('ana');
    expect(scope.links()).toEqual({ all: true, viewer: 'ana' });
    expect(scope.fingerprint(scope.links())).toBe('all:ana');
    expect(scope.readsNothing).toBe(false);
  });

  it('reads nothing through a rejected or turned off connection', async () => {
    world.connections = [
      connection('ana-canvas', 'ana', { status: 'rejected' }),
      connection('ftn-wiki', 'g:ftn', { status: 'disabled' }),
    ];
    world.sets = [{ connectionId: 'ftn-wiki', setId: 'commit-1' }];
    const scope = await world.of('ana');
    expect(scope.connectionIds).toEqual([]);
    expect(scope.setIds).toEqual([]);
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
    ];
    for (const change of changes) {
      change();
      const next = await fingerprintOf(world);
      expect(seen.has(next)).toBe(false);
      seen.add(next);
    }
  });
});
