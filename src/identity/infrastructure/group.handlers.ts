import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { Ban } from '../domain/ban.js';
import { UnknownUserError } from '../domain/errors.js';
import {
  checkSlug,
  Group,
  GroupNotFoundError,
  GroupSlugTakenError,
  groupIdsOf,
  normalizeEmailDomains,
} from '../domain/groups.js';
import {
  AddMemberCommand,
  CreateGroupCommand,
  RemoveMemberCommand,
  UpdateGroupCommand,
} from '../application/commands.js';
import { GroupsOfUserQuery, ListGroupsQuery } from '../application/queries.js';

// Groups as the seed sets them and admins add members to, on Prisma itself:
// the rule is the domain's (groupIdsOf)

const GROUP = { id: true, slug: true, name: true, emailDomains: true } as const;

const isPrismaError = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

@CommandHandler(CreateGroupCommand)
export class CreateGroupHandler implements ICommandHandler<CreateGroupCommand> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ data }: CreateGroupCommand) {
    try {
      return await this.txHost.tx.group.create({
        data: {
          slug: checkSlug(data.slug),
          name: data.name,
          emailDomains: normalizeEmailDomains(data.emailDomains),
        },
        select: { id: true },
      });
    } catch (error) {
      if (isPrismaError(error, 'P2002'))
        throw new GroupSlugTakenError(data.slug);
      throw error;
    }
  }
}

@CommandHandler(UpdateGroupCommand)
export class UpdateGroupHandler implements ICommandHandler<UpdateGroupCommand> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ groupId, data }: UpdateGroupCommand) {
    try {
      await this.txHost.tx.group.update({
        where: { id: groupId },
        data: {
          name: data.name,
          emailDomains:
            data.emailDomains && normalizeEmailDomains(data.emailDomains),
        },
      });
    } catch (error) {
      if (isPrismaError(error, 'P2025')) throw new GroupNotFoundError(groupId);
      throw error;
    }
  }
}

// A manual member, put there or taken out by an admin. GroupNotFoundError,
// UnknownUserError
async function checkMember(
  { tx }: PrismaTxHost,
  { groupId, userId }: AddMemberCommand,
) {
  if (!(await tx.group.findUnique({ where: { id: groupId } })))
    throw new GroupNotFoundError(groupId);
  if (!(await tx.user.findUnique({ where: { id: userId } })))
    throw new UnknownUserError(userId);
}

@CommandHandler(AddMemberCommand)
export class AddMemberHandler implements ICommandHandler<AddMemberCommand> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute(command: AddMemberCommand) {
    await checkMember(this.txHost, command);
    const { groupId, userId } = command;
    await this.txHost.tx.groupMember.createMany({
      data: { groupId, userId, source: 'manual' },
      skipDuplicates: true,
    });
  }
}

@CommandHandler(RemoveMemberCommand)
export class RemoveMemberHandler implements ICommandHandler<RemoveMemberCommand> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute(command: RemoveMemberCommand) {
    await checkMember(this.txHost, command);
    const { groupId, userId } = command;
    await this.txHost.tx.groupMember.deleteMany({ where: { groupId, userId } });
  }
}

@QueryHandler(GroupsOfUserQuery)
export class GroupsOfUserHandler implements IQueryHandler<GroupsOfUserQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ userId }: GroupsOfUserQuery) {
    const { tx } = this.txHost;
    const [user, groups] = await Promise.all([
      tx.user.findUnique({
        where: { id: userId },
        select: {
          email: true,
          emailVerified: true,
          banned: true,
          banExpires: true,
          groups: { select: { groupId: true } },
        },
      }),
      tx.group.findMany({ select: GROUP }),
    ]);
    if (!user) throw new UnknownUserError(userId);
    return groupIdsOf(
      {
        email: user.email,
        emailVerified: user.emailVerified,
        ban: user.banned ? new Ban(user.banExpires) : null,
      },
      groups.map((g) => new Group(g.id, g.slug, g.name, g.emailDomains)),
      new Set(user.groups.map((m) => m.groupId)),
    );
  }
}

@QueryHandler(ListGroupsQuery)
export class ListGroupsHandler implements IQueryHandler<ListGroupsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  execute() {
    return this.txHost.tx.group.findMany({
      select: GROUP,
      orderBy: { name: 'asc' },
    });
  }
}
