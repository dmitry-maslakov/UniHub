import { Prisma } from '../../../generated/prisma/client.js';
import type { LinkScope } from '../../application/access.queries.js';

// The one rule of which links a reader reads (connectors-v3.md, §3), as a
// Prisma filter and as SQL for the raw queries: every read, count and
// search of links goes through one of the two, so nothing is listed that
// can't be opened, or the other way round. A link is read when it is one of
// the reader's connections', or of a set they use. An admin reads every
// other link but no other user's own connection's, nor a set only such
// connections use: what someone connected is theirs alone.

// a user's own connection, of another user than the viewer
const othersOwn = (viewer: string) =>
  ({
    ownerType: 'user',
    ownerId: { not: viewer },
  }) satisfies Prisma.ConnectionWhereInput;

const NONE = { id: { in: [] } } satisfies Prisma.LinkWhereInput;

export function linkVisible(scope: LinkScope): Prisma.LinkWhereInput {
  if (scope.all)
    return {
      NOT: {
        OR: [
          { connection: { is: othersOwn(scope.viewer) } },
          {
            set: {
              is: {
                connections: {
                  some: {},
                  every: { connection: othersOwn(scope.viewer) },
                },
              },
            },
          },
        ],
      },
    };
  const { connectionIds, setIds } = scope;
  const branches: Prisma.LinkWhereInput[] = [];
  if (connectionIds.length)
    branches.push({ connectionId: { in: [...connectionIds] } });
  if (setIds.length) branches.push({ setId: { in: [...setIds] } });
  return branches.length ? { OR: branches } : NONE;
}

const ALIAS = /^[a-z_][a-z0-9_]*$/;

// The same, as a condition on the link aliased `alias` in a raw query
export function linkVisibleSql(scope: LinkScope, alias = 'l'): Prisma.Sql {
  if (!ALIAS.test(alias)) throw new Error(`not an alias: ${alias}`);
  const link = Prisma.raw(alias);
  if (scope.all) {
    const c = Prisma.raw('admin_c');
    const othersOwn = Prisma.sql`${c}."ownerType" = 'user'
      AND ${c}."ownerId" <> ${scope.viewer}`;
    return Prisma.sql`(
      NOT EXISTS (
        SELECT 1 FROM "Connection" ${c}
        WHERE ${c}.id = ${link}."connectionId" AND ${othersOwn}
      ) AND NOT (
        EXISTS (
          SELECT 1 FROM "ConnectionSet" admin_cs
          WHERE admin_cs."setId" = ${link}."setId"
        ) AND NOT EXISTS (
          SELECT 1 FROM "ConnectionSet" admin_cs
          JOIN "Connection" ${c} ON ${c}.id = admin_cs."connectionId"
          WHERE admin_cs."setId" = ${link}."setId" AND NOT (${othersOwn})
        )
      )
    )`;
  }
  const { connectionIds, setIds } = scope;
  const branches: Prisma.Sql[] = [];
  if (connectionIds.length)
    branches.push(
      Prisma.sql`${link}."connectionId" = ANY(${[...connectionIds]}::text[])`,
    );
  if (setIds.length)
    branches.push(Prisma.sql`${link}."setId" = ANY(${[...setIds]}::text[])`);
  return branches.length
    ? Prisma.sql`(${Prisma.join(branches, ' OR ')})`
    : Prisma.sql`FALSE`;
}
