import { Injectable } from '@nestjs/common';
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

export interface GroupData {
  slug: string;
  name: string;
  emailDomains: readonly string[];
}

export interface GroupDto {
  id: string;
  slug: string;
  name: string;
  emailDomains: string[];
}

// Groups as the seed sets them and admins add members to, on Prisma itself:
// the rule is the domain's (groupIdsOf)

const GROUP = { id: true, slug: true, name: true, emailDomains: true } as const;

const isPrismaError = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

// Groups, set by the seed and admins, so these name no actor
@Injectable()
export class Groups {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async create(data: GroupData): Promise<{ id: string }> {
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

  async update(
    groupId: string,
    data: Partial<Pick<GroupData, 'name' | 'emailDomains'>>,
  ) {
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

  // A manual member, put there or taken out by an admin. GroupNotFoundError,
  // UnknownUserError
  private async checkMember(groupId: string, userId: string) {
    const { tx } = this.txHost;
    if (!(await tx.group.findUnique({ where: { id: groupId } })))
      throw new GroupNotFoundError(groupId);
    if (!(await tx.user.findUnique({ where: { id: userId } })))
      throw new UnknownUserError(userId);
  }

  async addMember(groupId: string, userId: string) {
    await this.checkMember(groupId, userId);
    await this.txHost.tx.groupMember.createMany({
      data: { groupId, userId, source: 'manual' },
      skipDuplicates: true,
    });
  }

  async removeMember(groupId: string, userId: string) {
    await this.checkMember(groupId, userId);
    await this.txHost.tx.groupMember.deleteMany({ where: { groupId, userId } });
  }

  // the groups the user is in now, by id, `all` among them: the manual ones
  // and those whose email rule takes them; none for a banned user;
  // UnknownUserError for an id no user has
  async of(userId: string): Promise<string[]> {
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

  // the groups made, by name; `all` isn't one of them
  list(): Promise<GroupDto[]> {
    return this.txHost.tx.group.findMany({
      select: GROUP,
      orderBy: { name: 'asc' },
    });
  }
}
