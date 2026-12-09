import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  HiddenCourseRepository,
  type CourseKey,
} from '../domain/hidden-courses.js';

@Injectable()
export class PrismaHiddenCourseRepository extends HiddenCourseRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async ofUser(userId: string) {
    return this.txHost.tx.hiddenCourse.findMany({
      where: { userId },
      select: { space: true, key: true },
      orderBy: [{ space: 'asc' }, { key: 'asc' }],
    });
  }

  async hide(userId: string, courses: readonly CourseKey[]) {
    await this.txHost.tx.hiddenCourse.createMany({
      data: courses.map(({ space, key }) => ({ userId, space, key })),
      skipDuplicates: true,
    });
  }

  async unhide(userId: string, courses: readonly CourseKey[]) {
    await this.txHost.tx.hiddenCourse.deleteMany({
      where: {
        userId,
        OR: courses.map(({ space, key }) => ({ space, key })),
      },
    });
  }

  async removeAllOf(userId: string) {
    await this.txHost.tx.hiddenCourse.deleteMany({ where: { userId } });
  }
}
