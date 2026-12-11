import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { UserEmail as Row } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  CODE_ATTEMPTS,
  EmailTakenError,
  UserEmail,
  UserEmailRepository,
  type PendingCode,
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

const codeColumns = (code: PendingCode | null) => ({
  codeHash: code?.hash ?? null,
  codeSentAt: code?.sentAt ?? null,
  codeExpiresAt: code?.expiresAt ?? null,
  codeAttempts: code?.attempts ?? 0,
});

const isUnique = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

const isMissing = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

// A code still alive, as the conditions of one statement: whatever two
// requests at once decided, only what holds when it runs is written
const alive = (now: Date) => ({
  verifiedAt: null,
  codeAttempts: { lt: CODE_ATTEMPTS },
  codeExpiresAt: { gt: now },
});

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

  async primaryOf(userId: string) {
    const user = await this.txHost.tx.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    return user?.email ?? null;
  }

  // ON CONFLICT DO NOTHING: of two adds at once, one row
  async addPending(email: UserEmail) {
    const { count } = await this.txHost.tx.userEmail.createMany({
      data: {
        userId: email.userId,
        email: email.email,
        ...codeColumns(email.code),
      },
      skipDuplicates: true,
    });
    return count > 0;
  }

  async reissue(userId: string, email: string, code: PendingCode) {
    const { count } = await this.txHost.tx.userEmail.updateMany({
      where: { userId, email, verifiedAt: null },
      data: codeColumns(code),
    });
    return count > 0;
  }

  async spendTry(userId: string, email: string, codeHash: string, now: Date) {
    const [row] = await this.txHost.tx.userEmail.updateManyAndReturn({
      where: { userId, email, codeHash, ...alive(now) },
      data: { codeAttempts: { increment: 1 } },
      select: { codeAttempts: true },
    });
    return row ? row.codeAttempts : null;
  }

  async markVerified(userId: string, email: string, hash: string, now: Date) {
    try {
      const { count } = await this.txHost.tx.userEmail.updateMany({
        where: { userId, email, codeHash: hash, ...alive(now) },
        data: { verifiedAt: now, ...codeColumns(null) },
      });
      return count > 0;
    } catch (error) {
      // another user verified it first (the partial unique)
      if (isUnique(error)) throw new EmailTakenError(email);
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

  // Better Auth keeps the users' emails in lower case, as these are. An
  // address someone signed up with but never confirmed holds nothing
  async holderOf(email: string) {
    const user = await this.txHost.tx.user.findFirst({
      where: { email, emailVerified: true },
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
