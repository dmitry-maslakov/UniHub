import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { GroupsOfUserQuery } from '../../identity/contracts.js';
import { UserGroups } from '../application/scope.js';

// The groups a user is in now, as identity alone knows them
// (connectors-v3.md, §2): those an admin put them in and those whose email
// rule takes their verified address, asked afresh on every scope, so a
// change counts from the next request on
@Injectable()
export class IdentityUserGroups extends UserGroups {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  groupIdsOf(userId: string) {
    return this.queries.execute(new GroupsOfUserQuery(userId));
  }
}
