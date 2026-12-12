import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  CreateGroupCommand,
  GroupsOfUserQuery,
  ListGroupsQuery,
  UpdateGroupCommand,
} from '../../identity/contracts.js';
import {
  GroupDirectory,
  GroupsPort,
  type DeclaredGroup,
} from '../application/ports.js';

// identity's groups (connectors-v3.md, §2): the ones a user is in now, the
// manual list and the email rule both (GroupsOfUserQuery). Identity alone keeps who is in which.
@Injectable()
export class IdentityGroups extends GroupsPort {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  // `all` among them; none for a banned user
  groupsOf(userId: string) {
    return this.queries.execute(new GroupsOfUserQuery(userId));
  }
}

// identity's groups, set through its commands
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
