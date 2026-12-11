import { create, type MessageInitShape } from '@bufbuild/protobuf';
import type { EventBus } from '@nestjs/cqrs';
import {
  ConfigureDoneSchema,
  ConfigureResponseSchema,
  FieldSchema,
  FormSchema,
  type ConfigureRequest,
  type Manifest,
  type RunGrant,
} from '@app/connector-kit';
import {
  Connection,
  ConnectionRepository,
  type ConnectionState,
} from '../domain/connection.js';
import {
  ConnectorRepository,
  DEFAULT_TRAITS,
  type ConnectorEntry,
  type ConnectorTraits,
} from '../domain/connector.js';
import {
  ConnectionExistsError,
  ConnectorExistsError,
  UnreadableSecretsError,
} from '../domain/errors.js';
import {
  CourseSettingRepository,
  type CourseKey,
  type CourseMode,
  type CourseSetting,
} from '../domain/course-settings.js';
import {
  CoursePlacementRepository,
  type CoursePlacement,
} from '../domain/course-placements.js';
import { ConnectorKeyRepository, type ConnectorKey } from '../domain/keys.js';
import { sameOwner, type Owner } from '../domain/owner.js';
import {
  SecretsVault,
  type Sealed,
  type SealedFor,
} from '../domain/secrets-vault.js';
import { Configure } from './configure.js';
import { Connections } from './connections.js';
import { Connectors } from './connectors.js';
import { ConnectorKeys } from './keys.js';
import { OwnConnections } from './own-connections.js';
import {
  AdminsPort,
  BuiltinConnectors,
  ConnectorTransport,
  GroupDirectory,
  GroupsPort,
  type DeclaredGroup,
} from './ports.js';
import { Seed } from './seed.js';

// In-memory ports for the application's unit tests.

// what a fake connector answers Configure
export type Answer = MessageInitShape<typeof ConfigureResponseSchema>;

import { builtin, manifest } from '../domain/connectors.fixtures.js';

export {
  builtin,
  manifest,
  perUser,
  personal,
} from '../domain/connectors.fixtures.js';

export class InMemoryConnectors extends ConnectorRepository {
  readonly rows = new Map<string, ConnectorEntry>();

  constructor(connectors: ConnectorEntry[] = []) {
    super();
    for (const c of connectors) this.rows.set(c.id, c);
  }

  async all() {
    return [...this.rows.values()];
  }

  async find(id: string) {
    return this.rows.get(id) ?? null;
  }

  async saveBuiltin(connectors: readonly ConnectorEntry[]) {
    for (const c of connectors) {
      const kept = this.rows.get(c.id);
      if (kept && kept.transport !== 'builtin')
        throw new ConnectorExistsError(c.id);
      this.rows.set(c.id, c);
    }
  }

  async add(connector: ConnectorEntry) {
    if (this.rows.has(connector.id))
      throw new ConnectorExistsError(connector.id);
    this.rows.set(connector.id, connector);
  }

  async saveManifest(id: string, manifest: Manifest) {
    this.rows.set(id, { ...this.rows.get(id)!, manifest });
  }

  async removeOwnedBy(userId: string) {
    for (const [id, c] of this.rows)
      if (c.trust === 'personal' && c.ownerUserId === userId)
        this.rows.delete(id);
  }
}

// connections as last saved, with what sealed their secrets
export class InMemoryConnections extends ConnectionRepository {
  readonly rows = new Map<
    string,
    { state: ConnectionState; sealed: string | null }
  >();

  private all() {
    return [...this.rows.values()].map(({ state }) =>
      Connection.restore(state),
    );
  }

  async find(id: string) {
    const row = this.rows.get(id);
    return row ? Connection.restore(row.state) : null;
  }

  async ofOwner(owner: Owner) {
    return this.all().filter((c) => sameOwner(c.owner, owner));
  }

  async ofOwners(owners: readonly Owner[]) {
    return this.all().filter((c) => owners.some((o) => sameOwner(c.owner, o)));
  }

  async ofGroups() {
    return this.all().filter((c) => c.owner.type === 'group');
  }

  async ofKind(connectorId: string, kind: string, owner: Owner) {
    return this.all().filter(
      ({ snapshot: s }) =>
        s.connectorId === connectorId &&
        s.kind === kind &&
        sameOwner(s.owner, owner),
    );
  }

  async byIdentity(connectorId: string, owner: Owner, identity: string) {
    return (
      this.all().find(
        ({ snapshot: s }) =>
          s.connectorId === connectorId &&
          s.identity === identity &&
          sameOwner(s.owner, owner),
      ) ?? null
    );
  }

  async sealedOf(id: string) {
    return this.rows.get(id)?.sealed ?? null;
  }

  async ofConnector(connectorId: string) {
    return this.all().filter((c) => c.snapshot.connectorId === connectorId);
  }

  // a run's state isn't kept here: what a connection has before its first
  async stateOf(_id: string) {
    return null;
  }

  // as the database's unique (connector, owner, identity) keeps them
  async save(connection: Connection, sealed: string | null) {
    const s = connection.snapshot;
    if (
      s.identity !== null &&
      [...this.rows.values()].some(
        ({ state: o }) =>
          o.id !== s.id &&
          o.connectorId === s.connectorId &&
          o.identity === s.identity &&
          sameOwner(o.owner, s.owner),
      )
    )
      throw new ConnectionExistsError(s.connectorId);
    this.rows.set(connection.id, { state: { ...connection.snapshot }, sealed });
  }

  async saveStatus(connection: Connection) {
    const row = this.rows.get(connection.id)!;
    const { status, epoch } = connection.snapshot;
    row.state = { ...row.state, status, epoch };
  }

  async remove(id: string) {
    this.rows.delete(id);
  }
}

// course settings by "user space key"
export class InMemoryCourseSettings extends CourseSettingRepository {
  readonly rows = new Map<string, CourseMode>();

  async ofUser(userId: string): Promise<CourseSetting[]> {
    return [...this.rows]
      .map(([row, mode]) => [...row.split(' '), mode])
      .filter(([user]) => user === userId)
      .map(([, space, key, mode]) => ({
        space,
        key,
        mode: mode as CourseMode,
      }))
      .sort((a, b) =>
        a.space === b.space
          ? a.key.localeCompare(b.key)
          : a.space.localeCompare(b.space),
      );
  }

  async set(userId: string, courses: readonly CourseKey[], mode: CourseMode) {
    for (const { space, key } of courses)
      this.rows.set(`${userId} ${space} ${key}`, mode);
  }

  async reset(userId: string, courses: readonly CourseKey[]) {
    for (const { space, key } of courses)
      this.rows.delete(`${userId} ${space} ${key}`);
  }

  async removeAllOf(userId: string) {
    for (const row of this.rows.keys())
      if (row.startsWith(userId + ' ')) this.rows.delete(row);
  }
}

// placements by "user space key", in the order they were made
export class InMemoryCoursePlacements extends CoursePlacementRepository {
  readonly rows = new Map<string, CoursePlacement>();

  async ofUser(userId: string): Promise<CoursePlacement[]> {
    return [...this.rows]
      .filter(([row]) => row.startsWith(userId + ' '))
      .map(([, placement]) => placement)
      .sort((a, b) =>
        a.space === b.space
          ? a.key.localeCompare(b.key)
          : a.space.localeCompare(b.space),
      );
  }

  async set(userId: string, placement: CoursePlacement) {
    this.rows.set(`${userId} ${placement.space} ${placement.key}`, placement);
  }

  async remove(userId: string, { space, key }: CourseKey) {
    return this.rows.delete(`${userId} ${space} ${key}`);
  }

  async removeAllOf(userId: string) {
    for (const row of this.rows.keys())
      if (row.startsWith(userId + ' ')) this.rows.delete(row);
  }
}

export class InMemoryKeys extends ConnectorKeyRepository {
  readonly rows: (ConnectorKey & { hash: string })[] = [];

  async add(connectorId: string, hash: string) {
    const key = {
      id: `key-${this.rows.length + 1}`,
      connectorId,
      hash,
      createdAt: new Date(),
      revokedAt: null,
    };
    this.rows.push(key);
    return key;
  }

  async ofConnector(connectorId: string) {
    return this.rows.filter((k) => k.connectorId === connectorId);
  }

  async revoke(connectorId: string, keyId: string, at: Date) {
    const key = this.rows.find(
      (k) => k.id === keyId && k.connectorId === connectorId && !k.revokedAt,
    );
    if (key) key.revokedAt = at;
    return !!key;
  }

  async connectorOf(hash: string) {
    return (
      this.rows.find((k) => k.hash === hash && !k.revokedAt)?.connectorId ??
      null
    );
  }
}

// seals as readable JSON, bound to what it was sealed for: opens only for
// the same
export class FakeVault extends SecretsVault {
  seal(sealed: Sealed, sealedFor: SealedFor) {
    return JSON.stringify({ sealed, sealedFor });
  }

  open(text: string, sealedFor: SealedFor) {
    const { sealed, sealedFor: was } = JSON.parse(text) as {
      sealed: Sealed;
      sealedFor: SealedFor;
    };
    if (JSON.stringify(was) !== JSON.stringify(sealedFor))
      throw new UnreadableSecretsError();
    return sealed;
  }
}

// a connector's answers to Configure, by a function of the request; the
// requests kept in the order they came
export class FakeTransport extends ConnectorTransport {
  readonly requests: { connector: string; request: ConfigureRequest }[] = [];

  constructor(
    public answer: (request: ConfigureRequest) => Answer | Promise<Answer>,
  ) {
    super();
  }

  async configure(connector: ConnectorEntry, request: ConfigureRequest) {
    this.requests.push({ connector: connector.id, request });
    return create(ConfigureResponseSchema, await this.answer(request));
  }

  async describe(connector: ConnectorEntry) {
    return connector.manifest ?? manifest(connector.id);
  }

  readonly synced: { connector: string; grant: RunGrant }[] = [];

  async sync(connector: ConnectorEntry, grant: RunGrant) {
    this.synced.push({ connector: connector.id, grant });
  }
}

export const form = (
  step: string,
  fields: Parameters<typeof create<typeof FieldSchema>>[1][] = [],
): Answer => ({
  next: {
    case: 'form',
    value: create(FormSchema, {
      step,
      title: `Step ${step}`,
      fields: fields.map((f) => create(FieldSchema, f)),
    }),
  },
});

export const done = (
  value: {
    settings?: object;
    secrets?: object;
    label?: string;
    identity?: string;
  } = {},
): Answer => ({
  next: {
    case: 'done',
    value: create(ConfigureDoneSchema, {
      settingsJson: JSON.stringify(value.settings ?? {}),
      secretsJson: JSON.stringify(value.secrets ?? {}),
      label: value.label ?? 'A connection',
      identity: value.identity,
    }),
  },
});

export class FakeGroups extends GroupsPort {
  constructor(public readonly members: Record<string, string[]> = {}) {
    super();
  }

  async groupsOf(userId: string) {
    return ['all', ...(this.members[userId] ?? [])];
  }

  async exists(groupId: string) {
    return (
      groupId === 'all' ||
      Object.values(this.members).some((groups) => groups.includes(groupId))
    );
  }
}

// identity's groups, as the seed sets them
export class FakeGroupDirectory extends GroupDirectory {
  readonly rows: (DeclaredGroup & { id: string })[] = [];
  readonly calls: string[] = [];

  async list() {
    return this.rows.map((g) => ({ ...g }));
  }

  async create(group: DeclaredGroup) {
    const id = `group-${this.rows.length + 1}`;
    this.rows.push({ id, ...group });
    this.calls.push(`create ${group.slug}`);
    return id;
  }

  async update(id: string, group: Omit<DeclaredGroup, 'slug'>) {
    Object.assign(
      this.rows.find((g) => g.id === id)!,
      group,
    );
    this.calls.push(`update ${id}`);
  }
}

export class FakeAdmins extends AdminsPort {
  constructor(public readonly admins: string[] = []) {
    super();
  }

  async isAdmin(userId: string) {
    return this.admins.includes(userId);
  }
}

// the built-in connectors found, trusted unless `traits` declares
// otherwise by name
export class FakeBuiltin extends BuiltinConnectors {
  constructor(
    public manifests: Manifest[] = [],
    public traits: Record<string, Partial<ConnectorTraits>> = {},
  ) {
    super();
  }

  async found() {
    return this.manifests.map((manifest) => ({
      manifest,
      traits: { ...DEFAULT_TRAITS, ...this.traits[manifest.connector] },
    }));
  }
}

// what was published, in order
export class FakeEvents {
  readonly published: object[] = [];

  publish(event: object) {
    this.published.push(event);
  }

  get bus() {
    return this as unknown as EventBus;
  }
}

// the use cases on fakes of their ports
export function setup(
  connectors: ConnectorEntry[] = [builtin('canvas')],
  {
    answer = () => done(),
    members = {},
    admins = [],
  }: {
    answer?: FakeTransport['answer'];
    members?: Record<string, string[]>;
    admins?: string[];
  } = {},
) {
  const connectorRows = new InMemoryConnectors(connectors);
  const connections = new InMemoryConnections();
  const keys = new InMemoryKeys();
  const vault = new FakeVault();
  const transport = new FakeTransport(answer);
  const groups = new FakeGroups(members);
  const adminsPort = new FakeAdmins(admins);
  const events = new FakeEvents();
  const builtinFound = new FakeBuiltin();
  const directory = new FakeGroupDirectory();
  const registry = new Connectors(connectorRows, builtinFound, events.bus);
  const owned = new Connections(
    connections,
    connectorRows,
    vault,
    groups,
    adminsPort,
    events.bus,
  );
  const configure = new Configure(
    registry,
    transport,
    connections,
    owned,
    vault,
    groups,
    adminsPort,
    events.bus,
  );
  return {
    connectorRows,
    connections,
    keyRows: keys,
    vault,
    transport,
    events,
    builtinFound,
    registry,
    owned,
    configure,
    directory,
    seed: new Seed(directory, registry, configure, owned),
    own: new OwnConnections(connections, registry, configure),
    keys: new ConnectorKeys(registry, keys),
  };
}
