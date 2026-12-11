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
import type {
  CoursePlacement,
  CourseSetting,
} from '../../connections/contracts.js';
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
        options.rootIds
          ? options.rootIds.map((id) => `h-${id}`)
          : options.texts
            ? [...state.hashes, 't1']
            : state.hashes,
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
    searchable: async (rootIds?: readonly string[]) =>
      hashes.searchable(await scopes.of('ana'), { rootIds }),
    roots: async (
      settings: CourseSetting[],
      read: () => Promise<string[]>,
      placements: CoursePlacement[] = [],
    ) =>
      hashes.rootsByDefault(await scopes.of('ana'), settings, placements, read),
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

  // the courses a search covers by default: their top items' alone, kept
  // apart by which they are, in any order
  it("keeps the hashes of some top items under a key of their own, an admin's worked out too", async () => {
    const { searchable, asked, cache, state } = setUp();
    expect(await searchable(['b', 'a'])).toEqual(new Set(['h-b', 'h-a']));
    expect(await searchable(['a', 'b'])).toEqual(new Set(['h-b', 'h-a']));
    expect(asked()).toBe(1);
    expect(await searchable(['a'])).toEqual(new Set(['h-a']));
    expect(await searchable()).toEqual(new Set(['h1', 't1', 'm1']));
    expect(asked()).toBe(3);
    expect(cache.kept.size).toBe(3);

    state.standing = { kind: 'admin' };
    expect(await searchable()).toBeNull();
    expect(await searchable(['a'])).toEqual(new Set(['h-a']));
    expect(asked()).toBe(4);
  });

  it('finds nothing among no top items, asking nothing', async () => {
    const { searchable, asked } = setUp();
    expect(await searchable([])).toEqual(new Set());
    expect(asked()).toBe(0);
  });

  it('keeps the top items searched by default till a setting, a placement or the scope changes', async () => {
    const { roots, state } = setUp();
    const read = vi.fn(async () => ['os-root']);
    const main: CourseSetting[] = [
      { space: 'canvas', key: 'os', mode: 'main' },
    ];
    expect(await roots(main, read)).toEqual(['os-root']);
    expect(await roots(main, read)).toEqual(['os-root']);
    expect(read).toHaveBeenCalledTimes(1);
    await roots([{ ...main[0], mode: 'search' }], read);
    expect(read).toHaveBeenCalledTimes(2);
    const placed: CoursePlacement = {
      space: 'p:1',
      key: 'notes',
      into: { anchor: { space: 'canvas', key: 'os' } },
      year: null,
    };
    await roots(main, read, [placed]);
    await roots(main, read, [placed]);
    expect(read).toHaveBeenCalledTimes(3);
    await roots(main, read, [{ ...placed, year: 2026 }]);
    expect(read).toHaveBeenCalledTimes(4);
    state.connections = [active('mine', 1)];
    await roots(main, read);
    expect(read).toHaveBeenCalledTimes(5);
  });
});
