import { FakeBus } from '../../../test/fake-bus.js';
import {
  CourseRootsQuery,
  GrantSourcesQuery,
  SetsInUseQuery,
  VisibleHashesQuery,
} from '../../catalog/contracts.js';
import { StandingQuery, type Standing } from '../../identity/contracts.js';
import { ListContainedQuery } from '../../processing/contracts.js';
import {
  AccessScopes,
  OwnedConnections,
  UserGroups,
  type ConnectionStanding,
} from './scope.js';
import { VisibleHashCache, VisibleHashes } from './visible-hashes.js';

class InMemoryCache extends VisibleHashCache {
  readonly kept = new Map<string, readonly string[]>();

  async get(userId: string, key: string) {
    return this.kept.get(`${userId}:${key}`) ?? null;
  }

  async put(userId: string, key: string, hashes: readonly string[]) {
    this.kept.set(`${userId}:${key}`, hashes);
  }
}

const active = (id: string, epoch = 0): ConnectionStanding => ({
  id,
  ownerType: 'user',
  status: 'active',
  expiresAt: null,
  epoch,
});

function setUp() {
  const state = {
    standing: { kind: 'reader', courses: [] } as Standing,
    connections: [active('mine')],
    // a group's connection a grant of course os reads through
    granting: { ...active('wiki'), ownerType: 'group' } as ConnectionStanding,
    hashes: ['h1'],
  };
  const bus = new FakeBus([
    [StandingQuery, () => state.standing],
    [SetsInUseQuery, () => []],
    [CourseRootsQuery, () => ['os-2026']],
    [GrantSourcesQuery, () => [{ connectionId: 'wiki', setId: null }]],
    [
      VisibleHashesQuery,
      ({ options }: VisibleHashesQuery) =>
        options.texts ? [...state.hashes, 't1'] : state.hashes,
    ],
    [
      ListContainedQuery,
      ({ hashes }: ListContainedQuery) =>
        hashes.includes('h1' as never)
          ? [{ container: 'h1', path: 'a/b.c', hash: 'm1' }]
          : [],
    ],
  ]);
  const scopes = new AccessScopes(
    bus.queries,
    new (class extends UserGroups {
      async groupIdsOf() {
        return [];
      }
    })(),
    new (class extends OwnedConnections {
      async ownedBy() {
        return state.connections;
      }
      async subscribedBy() {
        return [];
      }
      async standingsOf() {
        return [state.granting];
      }
    })(),
  );
  const cache = new InMemoryCache();
  const hashes = new VisibleHashes(bus.queries, cache);
  const asked = () =>
    bus.sent.filter((q) => q instanceof VisibleHashesQuery).length;
  return {
    state,
    cache,
    asked,
    of: async () => hashes.of(await scopes.of('ana')),
    searchable: async () => hashes.searchable(await scopes.of('ana')),
  };
}

describe('VisibleHashes', () => {
  it('asks catalog once and keeps the answer for the same scope', async () => {
    const { of, asked } = setUp();
    expect(await of()).toEqual(new Set(['h1']));
    expect(await of()).toEqual(new Set(['h1']));
    expect(asked()).toBe(1);
  });

  it('asks again once who reads what changes', async () => {
    const { of, asked, state } = setUp();
    await of();
    state.connections = [active('mine', 1)];
    state.hashes = ['h1', 'h2'];
    expect(await of()).toEqual(new Set(['h1', 'h2']));
    expect(asked()).toBe(2);
  });

  it('asks again once a connection her grant reads through is rejected', async () => {
    const { of, asked, state } = setUp();
    state.standing = { kind: 'reader', courses: ['os'] };
    state.connections = [];
    await of();
    expect(await of()).toEqual(new Set(['h1']));
    expect(asked()).toBe(1);
    state.granting = { ...state.granting, status: 'rejected' };
    state.hashes = [];
    expect(await of()).toEqual(new Set());
    expect(asked()).toBe(2);
  });

  it('answers every hash for an admin and none for a ban, asking nothing', async () => {
    const { of, asked, state } = setUp();
    state.standing = { kind: 'admin' };
    expect(await of()).toBeNull();
    state.standing = { kind: 'banned' };
    expect(await of()).toEqual(new Set());
    expect(asked()).toBe(0);
  });

  it('keeps nothing for a scope that reads nothing', async () => {
    const { of, cache, state } = setUp();
    state.connections = [];
    expect(await of()).toEqual(new Set());
    expect(cache.kept.size).toBe(0);
  });

  // what a search may find: the bytes, their archives' members with a
  // text, and the items' texts, kept apart from the bytes alone
  it('adds the members and the texts for a search, kept apart from the bytes alone', async () => {
    const { of, searchable, asked, cache } = setUp();

    expect(await searchable()).toEqual(new Set(['h1', 't1', 'm1']));
    expect(await searchable()).toEqual(new Set(['h1', 't1', 'm1']));
    expect(await of()).toEqual(new Set(['h1']));
    expect(asked()).toBe(2);
    expect(cache.kept.size).toBe(2);
  });
});
