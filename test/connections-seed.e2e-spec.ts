import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable, Module, type INestApplication } from '@nestjs/common';
import { create } from '@bufbuild/protobuf';
import {
  ConfigureDoneSchema,
  ConfigureResponseSchema,
  parseManifest,
  type ConfigureRequest,
} from '@app/connector-kit';
import { seedConnections } from '../src/connections/cli/connections-seed.js';
import { BuiltinConnector } from '../src/connections/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { bootApp } from './app.js';

// A built-in connector of a group's wikis: a wiki's address its account
@BuiltinConnector()
@Injectable()
class SeedWikiConnector {
  describe() {
    return parseManifest({
      connector: 'seedwiki',
      title: 'Wiki',
      topType: 'course',
      initiator: 'RUN_INITIATOR_HUB',
      delivery: 'DELIVERY_PUSH',
      kinds: [
        {
          id: 'wiki',
          title: 'A wiki',
          multiple: true,
          owners: ['OWNER_KIND_GROUP'],
          fields: [{ key: 'url', label: 'Address', type: 'FIELD_TYPE_URL' }],
        },
      ],
    });
  }

  async configure({ answersJson }: ConfigureRequest) {
    const { url } = JSON.parse(answersJson) as { url: string };
    return create(ConfigureResponseSchema, {
      next: {
        case: 'done',
        value: create(ConfigureDoneSchema, {
          label: url,
          settingsJson: JSON.stringify({ url }),
          identity: url,
        }),
      },
    });
  }
}

@Module({ providers: [SeedWikiConnector] })
class SeedWikiModule {}

// The seed CLI's wiring: a YAML file read, the group made through identity,
// the external connector registered, the connection kept in postgres, and a
// second run that changes nothing. Its rules are the Seed's spec's.
describe('connections:seed', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const db = () => app.get(PrismaService);
  const file = join(tmpdir(), `seed-${process.pid}.yaml`);
  const yaml = `
groups:
  - id: seeded
    name: Seeded
    emailDomains: [seeded.test]
connectors:
  - id: seedpull
connections:
  - connector: seedwiki
    owner: { group: seeded }
    settings: { url: https://wiki.seeded.test/ana/ }
  - connector: seedpull
    owner: { group: seeded }
    name: Pulled
    settings: { courses: '1' }
`;

  const seed = async () => {
    const out: string[] = [];
    const log = vi
      .spyOn(console, 'log')
      .mockImplementation((line: string) => void out.push(line));
    try {
      await seedConnections(app, file);
    } finally {
      log.mockRestore();
    }
    return out.map((line) => line.split(' ')[0]);
  };

  beforeAll(async () => {
    app = await bootApp({ imports: [SeedWikiModule], role: 'api' });
    await writeFile(file, yaml);
  });

  afterAll(async () => {
    await db().connection.deleteMany({
      where: { connectorId: { in: ['seedwiki', 'seedpull'] } },
    });
    await db().connector.deleteMany({ where: { id: 'seedpull' } });
    await db().group.deleteMany({ where: { slug: 'seeded' } });
    await app.close();
  });

  it('makes what the file declares, then changes nothing', async () => {
    expect(await seed()).toEqual(['created', 'created', 'created', 'skipped']);
    expect(process.exitCode ?? 0).toBe(0);

    const group = await db().group.findUniqueOrThrow({
      where: { slug: 'seeded' },
    });
    expect(group.emailDomains).toEqual(['seeded.test']);
    expect(
      await db().connector.findUniqueOrThrow({ where: { id: 'seedpull' } }),
    ).toMatchObject({ transport: 'grpc', url: null });
    const made = await db().connection.findMany({
      where: { connectorId: 'seedwiki' },
    });
    expect(made).toMatchObject([
      {
        ownerType: 'group',
        ownerId: group.id,
        label: 'https://wiki.seeded.test/ana/',
        settings: { url: 'https://wiki.seeded.test/ana/' },
      },
    ]);

    expect(await seed()).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
      'skipped',
    ]);
    expect(
      await db().connection.findMany({ where: { connectorId: 'seedwiki' } }),
    ).toEqual(made);
    // the run the new connection asked for, once
    expect(await db().run.count({ where: { connectionId: made[0].id } })).toBe(
      1,
    );
  });
});
