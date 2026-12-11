import { Injectable } from '@nestjs/common';
import {
  CommandHandler,
  EventBus,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { UnknownUserError } from '../domain/errors.js';
import { GroupMembershipChangedEvent } from '../domain/events.js';
import {
  ALL_GROUP,
  checkSlug,
  Group,
  GroupEpoch,
  GroupNotFoundError,
  GroupRepository,
  groupIdsOf,
  normalizeEmailDomains,
} from '../domain/groups.js';
import {
  AddMemberCommand,
  CreateGroupCommand,
  DeleteGroupCommand,
  RemoveMemberCommand,
  UpdateGroupCommand,
  UserStandingChangedCommand,
} from './commands.js';
import {
  GroupEpochQuery,
  GroupsOfUserQuery,
  ListGroupMembersQuery,
  ListGroupsQuery,
  OwnGroupsQuery,
  type GroupDto,
} from './queries.js';

const dto = (group: Group): GroupDto => ({
  id: group.id,
  slug: group.slug,
  name: group.name,
  emailDomains: [...group.emailDomains],
});

// What changes who is in a group goes through here: the epoch goes up
// before the command answers, so the next request reads the new membership.
// The event follows, for whoever else keeps something of it.
@Injectable()
class MembershipChanges {
  constructor(
    private readonly epoch: GroupEpoch,
    private readonly events: EventBus,
  ) {}

  async changed(groupId: string, userId: string | null) {
    await this.epoch.bump();
    this.events.publish(new GroupMembershipChangedEvent(groupId, userId));
  }
}

@CommandHandler(CreateGroupCommand)
export class CreateGroupHandler implements ICommandHandler<CreateGroupCommand> {
  constructor(
    private readonly groups: GroupRepository,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ data }: CreateGroupCommand) {
    const group = await this.groups.create({
      slug: checkSlug(data.slug),
      name: data.name,
      emailDomains: normalizeEmailDomains(data.emailDomains),
    });
    await this.changes.changed(group.id, null);
    return { id: group.id };
  }
}

@CommandHandler(UpdateGroupCommand)
export class UpdateGroupHandler implements ICommandHandler<UpdateGroupCommand> {
  constructor(
    private readonly groups: GroupRepository,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ groupId, data }: UpdateGroupCommand) {
    const group = await this.groups.update(groupId, {
      name: data.name,
      emailDomains:
        data.emailDomains && normalizeEmailDomains(data.emailDomains),
    });
    if (!group) throw new GroupNotFoundError(groupId);
    if (data.emailDomains) await this.changes.changed(groupId, null);
  }
}

@CommandHandler(DeleteGroupCommand)
export class DeleteGroupHandler implements ICommandHandler<DeleteGroupCommand> {
  constructor(
    private readonly groups: GroupRepository,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ groupId }: DeleteGroupCommand) {
    if (!(await this.groups.delete(groupId)))
      throw new GroupNotFoundError(groupId);
    await this.changes.changed(groupId, null);
  }
}

@Injectable()
abstract class MemberHandler {
  constructor(
    protected readonly groups: GroupRepository,
    private readonly changes: MembershipChanges,
  ) {}

  protected abstract change(groupId: string, userId: string): Promise<boolean>;

  async execute({ groupId, userId }: AddMemberCommand) {
    if (!(await this.groups.findById(groupId)))
      throw new GroupNotFoundError(groupId);
    if (!(await this.groups.findPerson(userId)))
      throw new UnknownUserError(userId);
    const changed = await this.change(groupId, userId);
    // a no-op still bumps nothing: nobody's membership moved
    if (changed) await this.changes.changed(groupId, userId);
    return { changed };
  }
}

@CommandHandler(AddMemberCommand)
export class AddMemberHandler
  extends MemberHandler
  implements ICommandHandler<AddMemberCommand>
{
  protected change(groupId: string, userId: string) {
    return this.groups.addMember(groupId, userId);
  }
}

@CommandHandler(RemoveMemberCommand)
export class RemoveMemberHandler
  extends MemberHandler
  implements ICommandHandler<RemoveMemberCommand>
{
  protected change(groupId: string, userId: string) {
    return this.groups.removeMember(groupId, userId);
  }
}

// A user's email, verification or ban changed: their groups may have, and
// with them what a cached read of theirs was decided on.
@CommandHandler(UserStandingChangedCommand)
export class UserStandingChangedHandler implements ICommandHandler<UserStandingChangedCommand> {
  constructor(private readonly changes: MembershipChanges) {}

  execute({ userId }: UserStandingChangedCommand) {
    return this.changes.changed(ALL_GROUP, userId);
  }
}

@QueryHandler(GroupsOfUserQuery)
export class GroupsOfUserHandler implements IQueryHandler<GroupsOfUserQuery> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ userId }: GroupsOfUserQuery) {
    const [person, groups, manual] = await Promise.all([
      this.groups.findPerson(userId),
      this.groups.list(),
      this.groups.manualGroupIds(userId),
    ]);
    if (!person) throw new UnknownUserError(userId);
    return groupIdsOf(person, groups, manual);
  }
}

@QueryHandler(OwnGroupsQuery)
export class OwnGroupsHandler implements IQueryHandler<OwnGroupsQuery> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ userId }: OwnGroupsQuery) {
    const [person, groups, manual] = await Promise.all([
      this.groups.findPerson(userId),
      this.groups.list(),
      this.groups.manualGroupIds(userId),
    ]);
    if (!person) throw new UnknownUserError(userId);
    const member = new Set(groupIdsOf(person, groups, manual));
    const own = groups.filter((group) => member.has(group.id));
    // the ones by email only for someone in none, all a hint needs: a
    // member of any is told of no other
    const shown = own.length > 0 ? own : groups.filter((g) => g.byEmail);
    return shown.map((group) => ({
      id: group.id,
      name: group.name,
      emailDomains: [...group.emailDomains],
      member: member.has(group.id),
    }));
  }
}

@QueryHandler(GroupEpochQuery)
export class GroupEpochHandler implements IQueryHandler<GroupEpochQuery> {
  constructor(private readonly epoch: GroupEpoch) {}

  execute() {
    return this.epoch.current();
  }
}

@QueryHandler(ListGroupsQuery)
export class ListGroupsHandler implements IQueryHandler<ListGroupsQuery> {
  constructor(private readonly groups: GroupRepository) {}

  async execute() {
    return (await this.groups.list()).map(dto);
  }
}

@QueryHandler(ListGroupMembersQuery)
export class ListGroupMembersHandler implements IQueryHandler<ListGroupMembersQuery> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ groupId, limit, offset }: ListGroupMembersQuery) {
    const group = await this.groups.findById(groupId);
    if (!group) throw new GroupNotFoundError(groupId);
    return this.groups.members(group, { limit, offset });
  }
}

export { MembershipChanges };
