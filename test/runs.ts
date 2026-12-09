import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { toJson } from '@bufbuild/protobuf';
import { ManifestSchema, parseManifest } from '@app/connector-kit';
import type { ManifestJson } from '@app/plugin-sdk';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { fakeManifest } from './fake-plugins.js';

// A connector as the registry keeps it, and a group's connection of it,
// written straight to the tables: the specs of runs make their connections
// without a Configure.
export async function connectionOf(
  app: INestApplicationContext,
  {
    manifest = fakeManifest,
    transport = 'builtin',
  }: { manifest?: ManifestJson; transport?: 'builtin' | 'grpc' | 'http' } = {},
) {
  const prisma = app.get(PrismaService);
  const json = toJson(
    ManifestSchema,
    parseManifest(manifest),
  ) as Prisma.InputJsonValue;
  await prisma.connector.upsert({
    where: { id: manifest.connector },
    create: {
      id: manifest.connector,
      transport,
      trust: 'trusted',
      manifest: json,
    },
    update: { manifest: json },
  });
  const id = randomUUID();
  await prisma.connection.create({
    data: {
      id,
      connectorId: manifest.connector,
      kind: manifest.kinds[0].id,
      ownerType: 'group',
      ownerId: 'all',
      label: `run spec ${id}`,
      space: manifest.connector,
    },
  });
  return id;
}

// a connection's runs, newest first
export const runsOf = (app: INestApplicationContext, connectionId: string) =>
  app
    .get(PrismaService)
    .run.findMany({ where: { connectionId }, orderBy: { createdAt: 'desc' } });
