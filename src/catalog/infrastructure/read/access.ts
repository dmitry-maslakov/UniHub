import { Prisma } from '../../../generated/prisma/client.js';
import type { LinkScope } from '../../application/access.queries.js';

// The one rule of which links a reader reads (connectors-v3.md, §3), as a
// Prisma filter and as SQL for the raw queries: every read, count and
// search of links goes through one of the two, so nothing is listed that
// can't be opened, or the other way round. A link is read when it is one of
// the reader's connections', or of a set they use; or, when it is a top item
// of a course granted by hand or under one, when it is a group's
// connection's, or of a set one uses, that connection active and not
// expired. A grant never reaches a user's own connection: what someone
// connected is theirs alone, and so an admin, who reads every other link,
// reads no other user's own connection's, nor a set only such connections
// use. A top item's own link has no rootId of itself (rootId is the nearest
// ancestor of the top type), so a grant matches it by its item.

// a group's connection that grants at `at`
const grantingAt = (at: Date) =>
  ({
    ownerType: 'group',
    status: 'active',
    OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
  }) satisfies Prisma.ConnectionWhereInput;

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
  const { connectionIds, setIds, grantRoots, at } = scope;
  const branches: Prisma.LinkWhereInput[] = [];
  if (connectionIds.length)
    branches.push({ connectionId: { in: [...connectionIds] } });
  if (setIds.length) branches.push({ setId: { in: [...setIds] } });
  if (grantRoots.length)
    branches.push({
      AND: [
        {
          OR: [
            { rootId: { in: [...grantRoots] } },
            { itemId: { in: [...grantRoots] } },
          ],
        },
        {
          OR: [
            { connection: { is: grantingAt(at) } },
            {
              set: {
                is: { connections: { some: { connection: grantingAt(at) } } },
              },
            },
          ],
        },
      ],
    });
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
  const { connectionIds, setIds, grantRoots, at } = scope;
  const granting = (connection: Prisma.Sql) => Prisma.sql`
    ${connection}."ownerType" = 'group' AND ${connection}.status = 'active'
    AND (${connection}."expiresAt" IS NULL OR ${connection}."expiresAt" > ${at})`;
  const branches: Prisma.Sql[] = [];
  if (connectionIds.length)
    branches.push(
      Prisma.sql`${link}."connectionId" = ANY(${[...connectionIds]}::text[])`,
    );
  if (setIds.length)
    branches.push(Prisma.sql`${link}."setId" = ANY(${[...setIds]}::text[])`);
  if (grantRoots.length) {
    const c = Prisma.raw('grant_c');
    const roots = [...grantRoots];
    branches.push(Prisma.sql`(
      (${link}."rootId" = ANY(${roots}::text[])
        OR ${link}."itemId" = ANY(${roots}::text[])) AND (
        EXISTS (
          SELECT 1 FROM "Connection" ${c}
          WHERE ${c}.id = ${link}."connectionId" AND ${granting(c)}
        ) OR EXISTS (
          SELECT 1 FROM "ConnectionSet" grant_cs
          JOIN "Connection" ${c} ON ${c}.id = grant_cs."connectionId"
          WHERE grant_cs."setId" = ${link}."setId" AND ${granting(c)}
        )
      )
    )`);
  }
  return branches.length
    ? Prisma.sql`(${Prisma.join(branches, ' OR ')})`
    : Prisma.sql`FALSE`;
}
