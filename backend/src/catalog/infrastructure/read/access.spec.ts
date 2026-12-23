import type { LinkScope } from '../../application/access.queries.js';
import { linkVisible, linkVisibleSql } from './access.js';

const scope = (
  some: Partial<Omit<Extract<LinkScope, { all: false }>, 'all'>>,
): LinkScope => ({
  all: false,
  connectionIds: [],
  setIds: [],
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

  it('takes nothing but a plain alias into its SQL', () => {
    expect(() => linkVisibleSql(scope({}), 'l; DROP TABLE "Link"')).toThrow();
  });
});
