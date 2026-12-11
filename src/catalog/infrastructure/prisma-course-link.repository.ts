import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import type { CourseLink } from '../domain/course-link/course-link.js';
import { CourseLinkRepository } from '../domain/course-link/course-link.repository.js';
import type { TopItemKey } from '../domain/values.js';

@Injectable()
export class PrismaCourseLinkRepository extends CourseLinkRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  // as the admins' list leaves them out (read/admin.read.ts)
  async isOwnSpace(space: string) {
    const [{ own }] = await this.txHost.tx.$queryRaw<{ own: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM "Connection" c
        JOIN "Connector" k ON k.id = c."connectorId"
        WHERE c.space = ${space} AND k.trust = 'personal'
          AND c."ownerType" = 'user') AS own`;
    return own;
  }

  async save({ top: { space, key }, courseId, year }: CourseLink) {
    await this.txHost.tx.courseLink.upsert({
      where: { space_key: { space, key } },
      create: { space, key, courseId, year },
      update: { courseId, year },
    });
  }

  async remove({ space, key }: TopItemKey) {
    const { count } = await this.txHost.tx.courseLink.deleteMany({
      where: { space, key },
    });
    return count > 0;
  }
}
