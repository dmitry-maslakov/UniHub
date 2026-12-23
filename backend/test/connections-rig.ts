import { ConfigModule } from '@nestjs/config';
import { EventBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { create, type MessageInitShape } from '@bufbuild/protobuf';
import {
  ConfigureDoneSchema,
  ConfigureResponseSchema,
  type ConfigureRequest,
  type Manifest,
} from '@app/connector-kit';
import { Configure } from '../src/connections/application/configure.js';
import { Connections } from '../src/connections/application/connections.js';
import { Connectors } from '../src/connections/application/connectors.js';
import { CoursePlacements } from '../src/connections/application/course-placements.js';
import { CourseSettings } from '../src/connections/application/course-settings.js';
import { ConnectorKeys } from '../src/connections/application/keys.js';
import { OwnConnections } from '../src/connections/application/own-connections.js';
import { ConnectionReads } from '../src/connections/application/connection-reads.js';
import {
  BuiltinConnectors,
  ConnectorTransport,
} from '../src/connections/application/ports.js';
import { Seed } from '../src/connections/application/seed.js';
import { ConnectionRepository } from '../src/connections/domain/connection.js';
import {
  ConnectorRepository,
  DEFAULT_TRAITS,
  type ConnectorEntry,
  type ConnectorTraits,
} from '../src/connections/domain/connector.js';
import { CoursePlacementRepository } from '../src/connections/domain/course-placements.js';
import { CourseSettingRepository } from '../src/connections/domain/course-settings.js';
import { UnreadableSecretsError } from '../src/connections/domain/errors.js';
import { ConnectorKeyRepository } from '../src/connections/domain/keys.js';
import {
  SecretsVault,
  type Sealed,
  type SealedFor,
} from '../src/connections/domain/secrets-vault.js';
import { PrismaConnectionRepository } from '../src/connections/infrastructure/prisma-connection.repository.js';
import { PrismaConnectorKeyRepository } from '../src/connections/infrastructure/prisma-connector-key.repository.js';
import { PrismaConnectorRepository } from '../src/connections/infrastructure/prisma-connector.repository.js';
import { PrismaCoursePlacementRepository } from '../src/connections/infrastructure/prisma-course-placement.repository.js';
import { PrismaCourseSettingRepository } from '../src/connections/infrastructure/prisma-course-setting.repository.js';
import { Groups, type GroupData } from '../src/identity/contracts.js';
import { DatabaseModule } from '../src/platform/database/database.module.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';

export {
  builtin,
  manifest,
  perUser,
} from '../src/connections/domain/connectors.fixtures.js';

// Connections' use cases on the test Postgres, their repositories the
// app's, with stand-ins for what isn't the database: the connectors' calls,
// identity's groups, the built-in connectors found and the event bus. Each
// rig starts its connectors and its users with none of their rows.

export type Answer = MessageInitShape<typeof ConfigureResponseSchema>;

// seals as readable JSON, bound to what it was sealed for: opens only for
// the same
class FakeVault extends SecretsVault {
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
class FakeTransport extends ConnectorTransport {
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
}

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

// identity's groups: the ones a user is in, and those the seed sets
class FakeGroups {
  readonly rows: (GroupData & { id: string })[] = [];
  readonly calls: string[] = [];

  constructor(private readonly members: Record<string, string[]>) {}

  async of(userId: string) {
    return ['all', ...(this.members[userId] ?? [])];
  }

  async list() {
    return this.rows.map((g) => ({ ...g }));
  }

  async create(group: GroupData) {
    const id = `group-${this.rows.length + 1}`;
    this.rows.push({ id, ...group });
    this.calls.push(`create ${group.slug}`);
    return { id };
  }

  async update(id: string, group: Omit<GroupData, 'slug'>) {
    Object.assign(
      this.rows.find((g) => g.id === id)!,
      group,
    );
    this.calls.push(`update ${id}`);
  }
}

// the built-in connectors found
class FakeBuiltin extends BuiltinConnectors {
  manifests: Manifest[] = [];
  traits: Record<string, Partial<ConnectorTraits>> = {};

  async found() {
    return this.manifests.map((manifest) => ({
      manifest,
      traits: { ...DEFAULT_TRAITS, ...this.traits[manifest.connector] },
    }));
  }
}

// what was published, in order
class FakeEvents {
  readonly published: object[] = [];

  publish(event: object) {
    this.published.push(event);
  }
}

export const USERS = ['ana', 'bo', 'bob', 'eve'];

export async function connectionsRig(
  connectors: ConnectorEntry[],
  {
    answer = () => done(),
    members = {},
    // more connectors whose rows the rig starts without
    names = [],
  }: {
    answer?: FakeTransport['answer'];
    members?: Record<string, string[]>;
    names?: string[];
  } = {},
) {
  const transport = new FakeTransport(answer);
  const events = new FakeEvents();
  const builtinFound = new FakeBuiltin();
  const directory = new FakeGroups(members);
  const module = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
    providers: [
      { provide: ConnectionRepository, useClass: PrismaConnectionRepository },
      { provide: ConnectorRepository, useClass: PrismaConnectorRepository },
      {
        provide: ConnectorKeyRepository,
        useClass: PrismaConnectorKeyRepository,
      },
      {
        provide: CourseSettingRepository,
        useClass: PrismaCourseSettingRepository,
      },
      {
        provide: CoursePlacementRepository,
        useClass: PrismaCoursePlacementRepository,
      },
      { provide: SecretsVault, useClass: FakeVault },
      { provide: BuiltinConnectors, useValue: builtinFound },
      { provide: ConnectorTransport, useValue: transport },
      { provide: Groups, useValue: directory },
      { provide: EventBus, useValue: events },
      Connectors,
      Connections,
      ConnectionReads,
      Configure,
      ConnectorKeys,
      CourseSettings,
      CoursePlacements,
      Seed,
      OwnConnections,
    ],
  }).compile();
  await module.init();
  const db = module.get(PrismaService);
  const ids = [...connectors.map((c) => c.id), ...names];
  await db.connection.deleteMany({
    where: {
      OR: [
        { connectorId: { in: ids } },
        { ownerType: 'user', ownerId: { in: USERS } },
      ],
    },
  });
  await db.connector.deleteMany({ where: { id: { in: ids } } });
  await db.courseSetting.deleteMany({ where: { userId: { in: USERS } } });
  await db.coursePlacement.deleteMany({ where: { userId: { in: USERS } } });
  const connectorRows = module.get(ConnectorRepository);
  for (const connector of connectors) await connectorRows.add(connector);
  const repo = module.get(ConnectionRepository);

  return {
    module,
    db,
    transport,
    events,
    builtinFound,
    directory,
    connectorRows,
    vault: module.get(SecretsVault),
    registry: module.get(Connectors),
    owned: module.get(Connections),
    forRuns: module.get(ConnectionReads),
    configure: module.get(Configure),
    seed: module.get(Seed),
    own: module.get(OwnConnections),
    keys: module.get(ConnectorKeys),
    settings: module.get(CourseSettings),
    placements: module.get(CoursePlacements),
    // the connections of the rig's connectors, oldest first
    async connections() {
      const all = await Promise.all(ids.map((id) => repo.ofConnector(id)));
      return all
        .flat()
        .sort(
          (a, b) =>
            a.snapshot.createdAt.getTime() - b.snapshot.createdAt.getTime(),
        );
    },
    sealedOf: (id: string) => repo.sealedOf(id),
    close: () => module.close(),
  };
}

export type ConnectionsRig = Awaited<ReturnType<typeof connectionsRig>>;
