import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  CourseRootsQuery,
  GrantSourcesQuery,
  SetsInUseQuery,
  type GrantSource,
  type LinkScope,
  type LinkTier,
  type Reader,
  type SetInUse,
} from '../../catalog/contracts.js';
import { ALL_GROUP, StandingQuery } from '../../identity/contracts.js';

// Who reads what (connectors-v3.md, §3), the one rule every read, count and
// search goes through: a user reads a link of a connection they or one of
// their groups own, active and not expired, or of a set such a connection
// uses; and, under the top items of the courses granted them by hand, a
// link of a group's connection (catalog's read/access.ts). An admin reads
// everything but other users' own connections (what someone connected is
// theirs alone), a banned user nothing. A subscription to a group's connection
// gives no access: it only says what a search covers by default, with the
// user's own connections.

// A connection as far as reading through it goes: its owner's kind, whether
// it is on, until when its credential holds, and its epoch, which goes up
// whenever who reads through it may have changed
export interface ConnectionStanding {
  id: string;
  ownerType: 'user' | 'group';
  status: 'active' | 'rejected' | 'disabled';
  expiresAt: Date | null;
  epoch: number;
}

// a connection is read through while it's on and its credential holds:
// rejected, turned off or expired, the source no longer vouches for it
export const readableAt = (connection: ConnectionStanding, at: Date) =>
  connection.status === 'active' &&
  (connection.expiresAt === null || connection.expiresAt > at);

// The groups a user is in now (identity's, step 3): asked on every scope,
// so joining or leaving one counts from the next request on. The group of
// everyone (ALL_GROUP) is implicit: the scope counts everyone in it whether
// the answer names it or not
export abstract class UserGroups {
  abstract groupIdsOf(userId: string): Promise<readonly string[]>;
}

// Connections by their owners, and a user's subscriptions (connections')
export abstract class OwnedConnections {
  // the user's own connections and their groups', whatever their status
  abstract ownedBy(owners: {
    userId: string;
    groupIds: readonly string[];
  }): Promise<ConnectionStanding[]>;

  // the connections the user subscribed to
  abstract subscribedBy(userId: string): Promise<readonly string[]>;

  // these connections, whoever owns them (those a grant reads through, an
  // admin's subscriptions), whatever their status
  abstract standingsOf(ids: readonly string[]): Promise<ConnectionStanding[]>;
}

// a connection's part in a cache key: its epoch, and whether it is read
// through now
const stampOf = (connection: ConnectionStanding, at: Date) =>
  `${connection.epoch}${readableAt(connection, at) ? '' : '!'}`;

const EMPTY: readonly never[] = [];

// A user's scope at a time: what they read (links()), what a search covers
// by default (searchedByDefault()), and a fingerprint of either for caches
export class AccessScope {
  private constructor(
    readonly userId: string,
    readonly admin: boolean,
    readonly banned: boolean,
    // read through, an epoch each
    private readonly epochs: ReadonlyMap<string, number>,
    // every connection the scope depends on, read through or not, its stamp
    private readonly stamps: ReadonlyMap<string, string>,
    private readonly sets: readonly SetInUse[],
    readonly grantRoots: readonly string[],
    // what the grants read through now, a line each for the cache key
    private readonly granting: readonly string[],
    // the user's own connections and those subscribed to that they read
    readonly subscribedOrOwn: readonly string[],
    // the user's own connections they read
    private readonly own: readonly string[],
    readonly at: Date,
  ) {}

  static banned(userId: string, at: Date) {
    return new AccessScope(
      userId,
      false,
      true,
      new Map(),
      new Map(),
      [],
      [],
      [],
      [],
      [],
      at,
    );
  }

  static of({
    userId,
    admin,
    connections,
    subscribed,
    sets,
    grantRoots,
    grantSources = EMPTY,
    others = EMPTY,
    at,
  }: {
    userId: string;
    admin: boolean;
    // the user's own and their groups', whatever their status
    connections: readonly ConnectionStanding[];
    subscribed: readonly string[];
    // the sets the connections read through use
    sets: readonly SetInUse[];
    grantRoots: readonly string[];
    // what the grants of grantRoots would read through
    grantSources?: readonly GrantSource[];
    // the other connections the scope depends on: those of grantSources,
    // an admin's subscriptions
    others?: readonly ConnectionStanding[];
    at: Date;
  }) {
    const read = connections.filter((c) => readableAt(c, at));
    const epochs = new Map(read.map((c) => [c.id, c.epoch]));
    const known = new Map(
      [...others, ...connections].map((c) => [c.id, c] as const),
    );
    const stamps = new Map(
      [...known.values()].map((c) => [c.id, stampOf(c, at)] as const),
    );
    // a grant reads through a group's connection only while it is read
    // through; one rejected, expired or with a new epoch is a line of its own
    const granting = admin
      ? EMPTY
      : [
          ...new Set(
            grantSources.flatMap(({ connectionId, setId }) => {
              const c = known.get(connectionId);
              return c && c.ownerType === 'group' && readableAt(c, at)
                ? [`${connectionId}:${c.epoch}:${setId ?? ''}`]
                : [];
            }),
          ),
        ].sort();
    const own = read.filter((c) => c.ownerType === 'user').map((c) => c.id);
    // an admin reads every group's connection, so any they subscribed to
    const followed = admin
      ? subscribed
      : subscribed.filter((id) => epochs.has(id));
    return new AccessScope(
      userId,
      admin,
      false,
      epochs,
      stamps,
      sets.filter(({ connectionId }) => epochs.has(connectionId) || admin),
      admin ? EMPTY : grantRoots,
      granting,
      [...new Set([...own, ...followed])].sort(),
      own.sort(),
      at,
    );
  }

  // the connections read through, own and groups'
  get connectionIds(): readonly string[] {
    return [...this.epochs.keys()].sort();
  }

  // the sets those use
  get setIds(): readonly string[] {
    return this.setsOf(new Set(this.epochs.keys()));
  }

  // reads nothing at all: banned, or no connection, set or grant
  get readsNothing() {
    return (
      this.banned ||
      (!this.admin && !this.epochs.size && !this.grantRoots.length)
    );
  }

  // the links the user reads; an admin's are every one but other users'
  // own connections'
  links(): LinkScope {
    if (this.admin) return { all: true, viewer: this.userId };
    return this.scope(this.connectionIds, this.setIds);
  }

  // the links a search covers when it doesn't say otherwise: of the user's
  // own connections, those subscribed to and the courses granted them.
  // Never more than links()
  searchedByDefault(): LinkScope {
    return this.scope(
      this.subscribedOrOwn,
      this.setsOf(new Set(this.subscribedOrOwn)),
    );
  }

  // Which of the links the user reads an item's metadata comes from, first
  // to last (catalog's Reader): their own connections', those they
  // subscribed to, their groups' others, each with the sets it uses; then
  // anything else (a grant's, or for an admin any group's or set's)
  preference(): LinkTier[] {
    if (this.banned) return [];
    const own = new Set(this.own);
    const followed = new Set(this.subscribedOrOwn.filter((id) => !own.has(id)));
    const groups = new Set(
      this.connectionIds.filter((id) => !own.has(id) && !followed.has(id)),
    );
    return [own, followed, groups].map((ids) => ({
      connectionIds: [...ids].sort(),
      setIds: this.setsOf(ids),
    }));
  }

  // what catalog's reader queries take: the links read, and the preference
  reader(): Reader {
    return { scope: this.links(), prefer: this.preference() };
  }

  // what a scope of this user's reads, as a key for a cache: the
  // connections with their epochs and status, the sets, the granted top
  // items and the groups' connections the grants read through, with their
  // epochs, so any change to who reads what (a group joined or left, a
  // grant, a connection rejected or expired, its own or one a grant reads
  // through, a set replaced) is a key of its own
  fingerprint(scope: LinkScope) {
    // whose own connections an admin doesn't read is the viewer's alone:
    // a connection never changes its owner
    if (scope.all) return `all:${scope.viewer}`;
    const hash = createHash('sha256');
    for (const id of scope.connectionIds)
      hash.update(`c:${id}:${this.stamps.get(id) ?? '?'}\n`);
    for (const id of scope.setIds) hash.update(`s:${id}\n`);
    for (const id of scope.grantRoots) hash.update(`g:${id}\n`);
    if (scope.grantRoots.length)
      for (const line of this.granting) hash.update(`x:${line}\n`);
    return hash.digest('base64url');
  }

  private setsOf(connectionIds: ReadonlySet<string>) {
    const ids = this.sets
      .filter(({ connectionId }) => connectionIds.has(connectionId))
      .map(({ setId }) => setId);
    return [...new Set(ids)].sort();
  }

  private scope(
    connectionIds: readonly string[],
    setIds: readonly string[],
  ): LinkScope {
    if (this.banned)
      return {
        all: false,
        connectionIds: EMPTY,
        setIds: EMPTY,
        grantRoots: EMPTY,
        at: this.at,
      };
    return {
      all: false,
      connectionIds,
      setIds,
      grantRoots: [...this.grantRoots].sort(),
      at: this.at,
    };
  }
}

// A user's scope now, worked out afresh each time (nothing of it is cached:
// a grant taken back, a group left or a connection rejected counts from the
// next request on). From identity where they stand, their groups (the
// group of everyone among them), the connections they and the groups own,
// the sets those use, the top items of the courses granted them and the
// groups' connections those grants read through.
@Injectable()
export class AccessScopes {
  constructor(
    private readonly queries: QueryBus,
    private readonly groups: UserGroups,
    private readonly connections: OwnedConnections,
  ) {}

  async of(userId: string, at = new Date()): Promise<AccessScope> {
    const standing = await this.queries.execute(new StandingQuery(userId));
    if (standing.kind === 'banned') return AccessScope.banned(userId, at);
    const groupIds = [
      ...new Set([ALL_GROUP, ...(await this.groups.groupIdsOf(userId))]),
    ];
    const [connections, subscribed] = await Promise.all([
      this.connections.ownedBy({ userId, groupIds }),
      this.connections.subscribedBy(userId),
    ]);
    const admin = standing.kind === 'admin';
    const read = connections.filter((c) => readableAt(c, at)).map((c) => c.id);
    const courses = standing.kind === 'reader' ? standing.courses : [];
    const [sets, grantRoots] = await Promise.all([
      this.queries.execute(
        new SetsInUseQuery([
          ...new Set([...read, ...(admin ? subscribed : [])]),
        ]),
      ),
      courses.length
        ? this.queries.execute(new CourseRootsQuery(courses))
        : Promise.resolve([]),
    ]);
    const grantSources =
      !admin && grantRoots.length
        ? await this.queries.execute(new GrantSourcesQuery(grantRoots))
        : [];
    const owned = new Set(connections.map((c) => c.id));
    const otherIds = [
      ...new Set([
        ...grantSources.map((s) => s.connectionId),
        ...(admin ? subscribed : []),
      ]),
    ].filter((id) => !owned.has(id));
    const others = otherIds.length
      ? await this.connections.standingsOf(otherIds.sort())
      : [];
    return AccessScope.of({
      userId,
      admin,
      connections,
      subscribed,
      sets,
      grantRoots,
      grantSources,
      others,
      at,
    });
  }
}
