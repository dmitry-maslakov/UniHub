import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { RequestRepository, type Request } from '../domain/requests.js';

@Injectable()
export class PrismaRequestRepository extends RequestRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  of(accountId: string): Promise<Request[]> {
    return this.txHost.tx.requestedCourse.findMany({
      where: { accountId },
      select: { externalId: true, name: true, url: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { externalId: 'asc' }],
    });
  }

  async add(accountId: string, request: Omit<Request, 'createdAt'>) {
    await this.txHost.tx.requestedCourse.createMany({
      data: { accountId, ...request },
      skipDuplicates: true,
    });
  }

  async remove(accountId: string, externalId: string) {
    const { count } = await this.txHost.tx.requestedCourse.deleteMany({
      where: { accountId, externalId },
    });
    return count > 0;
  }
}
