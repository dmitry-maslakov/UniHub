import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ALL_GROUP,
  CreateGroupCommand,
  GroupsOfUserQuery,
  IsAdminQuery,
  ListGroupsQuery,
  UpdateGroupCommand,
} from '../../identity/contracts.js';
import {
  AdminsPort,
  GroupDirectory,
  GroupsPort,
  type DeclaredGroup,
} from '../application/ports.js';

// the group everyone is in, with no rows (identity's)
export { ALL_GROUP };

@Injectable()
export class IdentityAdmins extends AdminsPort {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  isAdmin(userId: string) {
    return this.queries.execute(new IsAdminQuery(userId));
  }
}

// identity's groups (connectors-v3.md, §2): the ones a user is in now, the
// manual list and the email rule both (GroupsOfUserQuery), and whether a
// group is there. Identity alone keeps who is in which.
@Injectable()
export class IdentityGroups extends GroupsPort {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  // `all` among them; none for a banned user
  groupsOf(userId: string) {
    return this.queries.execute(new GroupsOfUserQuery(userId));
  }

  async exists(groupId: string) {
    if (groupId === ALL_GROUP) return true;
    const groups = await this.queries.execute(new ListGroupsQuery());
    return groups.some((group) => group.id === groupId);
  }
}

// identity's groups, set through its commands as an admin's are
@Injectable()
export class IdentityGroupDirectory extends GroupDirectory {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
  ) {
    super();
  }

  list() {
    return this.queries.execute(new ListGroupsQuery());
  }

  async create(group: DeclaredGroup) {
    return (await this.commands.execute(new CreateGroupCommand(group))).id;
  }

  update(id: string, group: Omit<DeclaredGroup, 'slug'>) {
    return this.commands.execute(new UpdateGroupCommand(id, group));
  }
}
