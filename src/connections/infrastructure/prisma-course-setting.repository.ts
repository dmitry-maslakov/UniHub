import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  CourseSettingRepository,
  type CourseKey,
  type CourseMode,
} from '../domain/course-settings.js';

@Injectable()
export class PrismaCourseSettingRepository extends CourseSettingRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async ofUser(userId: string) {
    return this.txHost.tx.courseSetting.findMany({
      where: { userId },
      select: { space: true, key: true, mode: true },
      orderBy: [{ space: 'asc' }, { key: 'asc' }],
    });
  }

  // one statement for all of them, a row set already taking the new mode
  async set(userId: string, courses: readonly CourseKey[], mode: CourseMode) {
    const rows = courses.map(
      ({ space, key }) =>
        Prisma.sql`(${userId}, ${space}, ${key}, ${mode}::"CourseMode", now())`,
    );
    await this.txHost.tx.$executeRaw`
      INSERT INTO "CourseSetting" ("userId", "space", "key", "mode", "updatedAt")
      VALUES ${Prisma.join(rows)}
      ON CONFLICT ("userId", "space", "key")
      DO UPDATE SET "mode" = EXCLUDED."mode", "updatedAt" = now()`;
  }

  async reset(userId: string, courses: readonly CourseKey[]) {
    await this.txHost.tx.courseSetting.deleteMany({
      where: { userId, OR: courses.map(({ space, key }) => ({ space, key })) },
    });
  }

  // their settings, and their rows from before modes (Subscription,
  // HiddenCourse) till those tables are dropped: the migration's triggers
  // refuse a delete that doesn't say it's this, in its transaction
  async removeAllOf(userId: string) {
    await this.txHost.withTransaction(async () => {
      const tx = this.txHost.tx;
      await tx.courseSetting.deleteMany({ where: { userId } });
      await tx.$executeRaw`SELECT set_config('unihub.old_course_rows', 'remove', true)`;
      await tx.subscription.deleteMany({ where: { userId } });
      await tx.hiddenCourse.deleteMany({ where: { userId } });
    });
  }
}
