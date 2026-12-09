import { Readable } from 'node:stream';
import type { INestApplicationContext } from '@nestjs/common';
import { RunWriter, type ItemInput } from '../src/catalog/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';

type Owner = { type: 'user' | 'group'; id: string };

// What connectors would report, written the way a run writes it (RunWriter),
// for the read side's specs: a trusted connector of the spec's own, a space
// of its name, connections owned by users or groups, and runs that send
// items and the bytes they name. Items' keys are the spec's: a spec names
// its own, so specs sharing a database don't meet.
export function sources(app: INestApplicationContext, connectorId: string) {
  const db = () => app.get(PrismaService);
  const writer = () => app.get(RunWriter);
  let n = 0;

  const connector = () =>
    db().connector.upsert({
      where: { id: connectorId },
      create: { id: connectorId, transport: 'builtin', trust: 'trusted' },
      update: {},
    });

  return {
    // a group of these users, by hand; its id
    async group(slug: string, userIds: string[]) {
      const { id } = await db().group.create({
        data: {
          slug,
          name: slug,
          members: {
            create: userIds.map((userId) => ({ userId, source: 'manual' })),
          },
        },
      });
      return id;
    },

    // a connection of the connector, active, owned by `owner`
    async connection(owner: Owner) {
      await connector();
      const { id } = await db().connection.create({
        data: {
          connectorId,
          kind: 'k',
          ownerType: owner.type,
          ownerId: owner.id,
          label: `${connectorId} ${++n}`,
          space: connectorId,
        },
      });
      return id;
    },

    // One complete run of the connection: the items, then the bytes of
    // their content ids (`bytes`, by content id) the hub doesn't have yet
    async run(
      connectionId: string,
      items: ItemInput[],
      bytes: Record<string, Buffer> = {},
    ) {
      const { id } = await db().run.create({
        data: { connectionId, trigger: 'manual', status: 'succeeded' },
      });
      const ctx = {
        runId: id,
        connectionId,
        space: connectorId,
        trusted: true,
        topType: 'course',
      };
      await writer().upsert(ctx, items);
      const named = Object.keys(bytes);
      if (named.length)
        for (const { contentId, state } of await writer().have(ctx, named))
          if (state === 'missing')
            await writer().putBlob(
              ctx,
              contentId,
              Readable.from([bytes[contentId]]),
            );
      await writer().finish(ctx, { state: {} });
    },

    // an item's id, by its key in the connector's space
    async itemId(key: string) {
      const { id } = await db().item.findUniqueOrThrow({
        where: { space_key: { space: connectorId, key } },
        select: { id: true },
      });
      return id;
    },
  };
}
