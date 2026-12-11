import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { UserEmail as Row } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  EmailTakenError,
  UserEmail,
  UserEmailRepository,
} from '../domain/emails.js';

const toEmail = (row: Row) =>
  new UserEmail(
    row.userId,
    row.email,
    row.verifiedAt,
    row.codeHash && row.codeSentAt && row.codeExpiresAt
      ? {
          hash: row.codeHash,
          sentAt: row.codeSentAt,
          expiresAt: row.codeExpiresAt,
          attempts: row.codeAttempts,
        }
      : null,
  );

const isUnique = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

const isMissing = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

@Injectable()
export class PrismaUserEmailRepository extends UserEmailRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async listOf(userId: string) {
    const rows = await this.txHost.tx.userEmail.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { email: 'asc' }],
    });
    return rows.map(toEmail);
  }

  async find(userId: string, email: string) {
    const row = await this.txHost.tx.userEmail.findUnique({
      where: { userId_email: { userId, email } },
    });
    return row && toEmail(row);
  }

  async save(email: UserEmail) {
    const data = {
      verifiedAt: email.verifiedAt,
      codeHash: email.code?.hash ?? null,
      codeSentAt: email.code?.sentAt ?? null,
      codeExpiresAt: email.code?.expiresAt ?? null,
      codeAttempts: email.code?.attempts ?? 0,
    };
    // no upsert: with the partial unique on the table, Prisma's ON
    // CONFLICT names no constraint postgres takes. A new address is never
    // verified, so its insert clashes with nothing but itself, added twice
    // at once
    try {
      const where = { userId: email.userId, email: email.email };
      const { count } = await this.txHost.tx.userEmail.updateMany({
        where,
        data,
      });
      if (count === 0)
        await this.txHost.tx.userEmail.createMany({
          data: { ...where, ...data },
          skipDuplicates: true,
        });
    } catch (error) {
      // another user verified it first (the partial unique)
      if (isUnique(error)) throw new EmailTakenError(email.email);
      throw error;
    }
  }

  async remove(userId: string, email: string) {
    try {
      return toEmail(
        await this.txHost.tx.userEmail.delete({
          where: { userId_email: { userId, email } },
        }),
      );
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  // Better Auth keeps the users' emails in lower case, as these are
  async holderOf(email: string) {
    const user = await this.txHost.tx.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (user) return { userId: user.id, primary: true };
    const extra = await this.txHost.tx.userEmail.findFirst({
      where: { email, verifiedAt: { not: null } },
      select: { userId: true },
    });
    return extra && { userId: extra.userId, primary: false };
  }
}
