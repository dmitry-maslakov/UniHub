import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { INestApplicationContext } from '@nestjs/common';
import { RunWriter, type ItemInput } from '../src/catalog/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';

// What a trusted connector writes, for the e2e specs: a connection of a
// user or of a group, and runs of it that send items and bytes through the
// hub's own RunWriter, as a transport does. The rules are the unit specs'.

export interface Source {
  connectionId: string;
  // items as a run sends them, each run of its own
  send: (items: readonly ItemInput[]) => Promise<void>;
  // the bytes of a content id the hub doesn't have yet
  upload: (contentId: string, content: string | Buffer) => Promise<string>;
}

export async function sourceOf(
  app: INestApplicationContext,
  {
    connector,
    owner,
    topType = 'course',
  }: {
    connector: string;
    owner: { type: 'user' | 'group'; id: string };
    topType?: string;
  },
): Promise<Source> {
  const db = app.get(PrismaService);
  const writer = app.get(RunWriter);
  await db.connector.upsert({
    where: { id: connector },
    create: { id: connector, transport: 'builtin', trust: 'trusted' },
    update: {},
  });
  const { id: connectionId } = await db.connection.create({
    data: {
      connectorId: connector,
      kind: 'test',
      ownerType: owner.type,
      ownerId: owner.id,
      label: `${connector} ${randomUUID()}`,
      space: connector,
    },
  });
  const run = async () => {
    const { id } = await db.run.create({
      // history only: the writer reads no status
      data: { connectionId, trigger: 'manual', status: 'succeeded' },
    });
    return {
      runId: id,
      connectionId,
      space: connector,
      trusted: true,
      topType,
    };
  };
  return {
    connectionId,
    send: async (items) => writer.upsert(await run(), items),
    upload: async (contentId, content) => {
      const ctx = await run();
      await writer.have(ctx, [contentId]);
      const { hash } = await writer.putBlob(
        ctx,
        contentId,
        Readable.from([Buffer.from(content)]),
      );
      return hash;
    },
  };
}
