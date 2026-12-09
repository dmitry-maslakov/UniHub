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
