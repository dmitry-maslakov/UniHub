import type { LinkScope } from '../../application/access.queries.js';
import { linkVisible, linkVisibleSql } from './access.js';

const at = new Date('2026-12-09T12:00:00Z');

const scope = (
  some: Partial<Omit<Extract<LinkScope, { all: false }>, 'all'>>,
): LinkScope => ({
  all: false,
  connectionIds: [],
  setIds: [],
  grantRoots: [],
  at,
  ...some,
});

// the SQL as one line, its parameters apart
const flat = (sql: { text: string }) => sql.text.replace(/\s+/g, ' ').trim();

describe('linkVisible', () => {
  it("reads every link of an admin's scope but other users' own connections'", () => {
    const admin = { all: true, viewer: 'root' } as const;
    const othersOwn = { ownerType: 'user', ownerId: { not: 'root' } };
    expect(linkVisible(admin)).toEqual({
      NOT: {
        OR: [
          { connection: { is: othersOwn } },
          {
            set: {
              is: {
                connections: { some: {}, every: { connection: othersOwn } },
              },
            },
          },
        ],
      },
    });
    const sql = linkVisibleSql(admin);
    expect(flat(sql)).toContain(
      `NOT EXISTS ( SELECT 1 FROM "Connection" admin_c WHERE admin_c.id = l."connectionId" AND admin_c."ownerType" = 'user' AND admin_c."ownerId" <> $1 )`,
    );
    expect(sql.values).toEqual(['root', 'root']);
  });

  it('reads no link of a scope with nothing in it (a ban)', () => {
    expect(linkVisible(scope({}))).toEqual({ id: { in: [] } });
    expect(flat(linkVisibleSql(scope({})))).toBe('FALSE');
  });

  it("reads the links of the reader's connections and of the sets they use", () => {
    expect(
      linkVisible(scope({ connectionIds: ['own', 'group'], setIds: ['s'] })),
    ).toEqual({
      OR: [
        { connectionId: { in: ['own', 'group'] } },
        { setId: { in: ['s'] } },
      ],
    });
    const sql = linkVisibleSql(
      scope({ connectionIds: ['own'], setIds: ['s'] }),
      'link',
    );
    expect(flat(sql)).toBe(
      '(link."connectionId" = ANY($1::text[]) OR link."setId" = ANY($2::text[]))',
    );
    expect(sql.values).toEqual([['own'], ['s']]);
  });

  it("grants a course's links only through groups' connections active at the time", () => {
    const [grant] = (
      linkVisible(scope({ grantRoots: ['root'] })) as {
        OR: [object];
      }
    ).OR;
    const granting = {
      ownerType: 'group',
      status: 'active',
      OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
    };
    expect(grant).toEqual({
      AND: [
        { OR: [{ rootId: { in: ['root'] } }, { itemId: { in: ['root'] } }] },
        {
          OR: [
            { connection: { is: granting } },
            {
              set: { is: { connections: { some: { connection: granting } } } },
            },
          ],
        },
      ],
    });
  });

  // rootId is the nearest ancestor of the top type, so the top item's own
  // link has none of itself: a course granted is listed by its item
  it("grants the top item's own link, by its item, as well as what's under it", () => {
    const [grant] = (
      linkVisible(scope({ grantRoots: ['root'] })) as {
        OR: [{ AND: [{ OR: object[] }, object] }];
      }
    ).OR;
    expect(grant.AND[0].OR).toContainEqual({ itemId: { in: ['root'] } });
    const text = flat(linkVisibleSql(scope({ grantRoots: ['root'] })));
    expect(text).toContain(
      '(l."rootId" = ANY($1::text[]) OR l."itemId" = ANY($2::text[]))',
    );
  });

  it('grants in SQL as it does in Prisma', () => {
    const sql = linkVisibleSql(scope({ grantRoots: ['root'] }));
    const text = flat(sql);
    expect(text).toContain('l."rootId" = ANY($1::text[])');
    expect(text).toContain('l."itemId" = ANY($2::text[])');
    // once for the link's connection, once for a connection using its set
    expect(
      text.match(/"ownerType" = 'group' AND grant_c.status = 'active'/g),
    ).toHaveLength(2);
    expect(text).toContain('grant_cs."setId" = l."setId"');
    expect(sql.values).toEqual([['root'], ['root'], at, at]);
  });

  it('takes nothing but a plain alias into its SQL', () => {
    expect(() => linkVisibleSql(scope({}), 'l; DROP TABLE "Link"')).toThrow();
  });
});
