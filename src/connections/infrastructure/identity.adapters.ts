import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  CreateGroupCommand,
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

// the group everyone is in, with no rows (connectors-v3-plan.md, step 2)
export const ALL_GROUP = 'all';

@Injectable()
export class IdentityAdmins extends AdminsPort {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  isAdmin(userId: string) {
    return this.queries.execute(new IsAdminQuery(userId));
  }
}

// A stand-in for identity's groups (connectors-v3-plan.md, step 3), which
// come in parallel: everyone is in the implicit group alone, and it's the
// only one there is. Replaced by an adapter on identity's queries
// (GroupsOfUserQuery) once they're there.
@Injectable()
export class StubGroups extends GroupsPort {
  async groupsOf() {
    return [ALL_GROUP];
  }

  async exists(groupId: string) {
    return groupId === ALL_GROUP;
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
