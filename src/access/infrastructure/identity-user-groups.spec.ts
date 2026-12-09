import type { QueryBus } from '@nestjs/cqrs';
import { ALL_GROUP, GroupsOfUserQuery } from '../../identity/contracts.js';
import { IdentityUserGroups } from './identity-user-groups.js';

describe('IdentityUserGroups', () => {
  it("answers identity's groups of the user, asked afresh each time", async () => {
    let groups = [ALL_GROUP];
    const execute = vi.fn(async (query: unknown) => {
      expect(query).toBeInstanceOf(GroupsOfUserQuery);
      expect((query as GroupsOfUserQuery).userId).toBe('ana');
      return groups;
    });
    const user = new IdentityUserGroups({ execute } as unknown as QueryBus);

    expect(await user.groupIdsOf('ana')).toEqual([ALL_GROUP]);
    groups = [ALL_GROUP, 'ftn'];
    expect(await user.groupIdsOf('ana')).toEqual([ALL_GROUP, 'ftn']);
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
