import type { QueryBus } from '@nestjs/cqrs';
import {
  GroupsOfUserQuery,
  ListGroupsQuery,
} from '../../identity/contracts.js';
import { ALL_GROUP, IdentityGroups } from './identity.adapters.js';

// identity's answers, by query: whom the rule and the list put where
const identity = (members: Record<string, string[]>, groupIds: string[]) =>
  ({
    execute: vi.fn(async (query: unknown) => {
      if (query instanceof GroupsOfUserQuery)
        return [ALL_GROUP, ...(members[query.userId] ?? [])];
      if (query instanceof ListGroupsQuery)
        return groupIds.map((id) => ({
          id,
          slug: id,
          name: id,
          emailDomains: [],
        }));
      throw new Error(`unexpected ${String(query)}`);
    }),
  }) as unknown as QueryBus;

describe('IdentityGroups', () => {
  const groups = new IdentityGroups(identity({ ana: ['ftn'] }, ['ftn', 'pmf']));

  it("asks identity for a user's groups, `all` among them", async () => {
    expect(await groups.groupsOf('ana')).toEqual([ALL_GROUP, 'ftn']);
    expect(await groups.groupsOf('bob')).toEqual([ALL_GROUP]);
  });

  it('knows a group identity has, and `all`, which it has no row for', async () => {
    expect(await groups.exists('pmf')).toBe(true);
    expect(await groups.exists(ALL_GROUP)).toBe(true);
    expect(await groups.exists('nope')).toBe(false);
  });
});
