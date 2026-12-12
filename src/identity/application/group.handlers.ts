import { Injectable } from '@nestjs/common';
import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { UnknownUserError } from '../domain/errors.js';
import {
  checkSlug,
  Group,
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
} from './commands.js';
import {
  GroupsOfUserQuery,
  ListGroupMembersQuery,
  ListGroupsQuery,
  type GroupDto,
} from './queries.js';

const dto = (group: Group): GroupDto => ({
  id: group.id,
  slug: group.slug,
  name: group.name,
  emailDomains: [...group.emailDomains],
});

@CommandHandler(CreateGroupCommand)
export class CreateGroupHandler implements ICommandHandler<CreateGroupCommand> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ data }: CreateGroupCommand) {
    const group = await this.groups.create({
      slug: checkSlug(data.slug),
      name: data.name,
      emailDomains: normalizeEmailDomains(data.emailDomains),
    });
    return { id: group.id };
  }
}

@CommandHandler(UpdateGroupCommand)
export class UpdateGroupHandler implements ICommandHandler<UpdateGroupCommand> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ groupId, data }: UpdateGroupCommand) {
    const group = await this.groups.update(groupId, {
      name: data.name,
      emailDomains:
        data.emailDomains && normalizeEmailDomains(data.emailDomains),
    });
    if (!group) throw new GroupNotFoundError(groupId);
  }
}

@CommandHandler(DeleteGroupCommand)
export class DeleteGroupHandler implements ICommandHandler<DeleteGroupCommand> {
  constructor(private readonly groups: GroupRepository) {}

  async execute({ groupId }: DeleteGroupCommand) {
    if (!(await this.groups.delete(groupId)))
      throw new GroupNotFoundError(groupId);
  }
}

@Injectable()
abstract class MemberHandler {
  constructor(protected readonly groups: GroupRepository) {}

  protected abstract change(groupId: string, userId: string): Promise<boolean>;

  async execute({ groupId, userId }: AddMemberCommand) {
    if (!(await this.groups.findById(groupId)))
      throw new GroupNotFoundError(groupId);
    if (!(await this.groups.findPerson(userId)))
      throw new UnknownUserError(userId);
    return { changed: await this.change(groupId, userId) };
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
