import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { Group as Row } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { Ban } from '../domain/ban.js';
import {
  Group,
  GroupRepository,
  GroupSlugTakenError,
  type GroupMemberView,
} from '../domain/groups.js';

const toGroup = (row: Row) =>
  new Group(row.id, row.slug, row.name, row.emailDomains);

const isUnique = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

const isMissing = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

@Injectable()
export class PrismaGroupRepository extends GroupRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async list() {
    const rows = await this.txHost.tx.group.findMany({
      orderBy: { name: 'asc' },
    });
    return rows.map(toGroup);
  }

  async findById(id: string) {
    const row = await this.txHost.tx.group.findUnique({ where: { id } });
    return row && toGroup(row);
  }

  async create(data: {
    slug: string;
    name: string;
    emailDomains: readonly string[];
  }) {
    try {
      const row = await this.txHost.tx.group.create({
        data: { ...data, emailDomains: [...data.emailDomains] },
      });
      return toGroup(row);
    } catch (error) {
      if (isUnique(error)) throw new GroupSlugTakenError(data.slug);
      throw error;
    }
  }

  async update(
    id: string,
    data: { name?: string; emailDomains?: readonly string[] },
  ) {
    try {
      const row = await this.txHost.tx.group.update({
        where: { id },
        data: {
          name: data.name,
          emailDomains: data.emailDomains && [...data.emailDomains],
        },
      });
      return toGroup(row);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async delete(id: string) {
    const { count } = await this.txHost.tx.group.deleteMany({ where: { id } });
    return count > 0;
  }

  async addMember(groupId: string, userId: string) {
    const { count } = await this.txHost.tx.groupMember.createMany({
      data: { groupId, userId, source: 'manual' },
      skipDuplicates: true,
    });
    return count > 0;
  }

  async removeMember(groupId: string, userId: string) {
    const { count } = await this.txHost.tx.groupMember.deleteMany({
      where: { groupId, userId },
    });
    return count > 0;
  }

  async manualGroupIds(userId: string) {
    const rows = await this.txHost.tx.groupMember.findMany({
      where: { userId },
      select: { groupId: true },
    });
    return new Set(rows.map((row) => row.groupId));
  }

  async findPerson(userId: string) {
    const row = await this.txHost.tx.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        emailVerified: true,
        banned: true,
        banExpires: true,
        emails: {
          where: { verifiedAt: { not: null } },
          select: { email: true },
        },
      },
    });
    return (
      row && {
        email: row.email,
        emailVerified: row.emailVerified,
        verifiedEmails: row.emails.map((e) => e.email),
        ban: row.banned ? new Ban(row.banExpires) : null,
      }
    );
  }

  // The rule's members are found by their emails, the primary and the
  // school ones verified, not kept as rows, so a change of the rule or of
  // someone's email counts at once. Better Auth keeps emails in lower case.
  async members(
    group: Group,
    { limit, offset }: { limit: number; offset: number },
  ): Promise<GroupMemberView[]> {
    const rows = await this.txHost.tx.user.findMany({
      where: {
        OR: [
          { groups: { some: { groupId: group.id } } },
          ...group.emailDomains.flatMap((domain) => {
            const email = {
              endsWith: `@${domain}`,
              mode: 'insensitive' as const,
            };
            return [
              { emailVerified: true, email },
              { emails: { some: { verifiedAt: { not: null }, email } } },
            ];
          }),
        ],
      },
      select: {
        id: true,
        name: true,
        email: true,
        groups: { where: { groupId: group.id }, select: { groupId: true } },
      },
      orderBy: [{ email: 'asc' }, { id: 'asc' }],
      take: limit,
      skip: offset,
    });
    return rows.map((row) => ({
      userId: row.id,
      name: row.name,
      email: row.email,
      source: row.groups.length > 0 ? 'manual' : 'rule',
    }));
  }
}
