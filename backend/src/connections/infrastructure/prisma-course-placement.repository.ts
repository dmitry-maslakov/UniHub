import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import type { CourseKey } from '../domain/course-settings.js';
import {
  CoursePlacementRepository,
  type CoursePlacement,
} from '../domain/course-placements.js';

@Injectable()
export class PrismaCoursePlacementRepository extends CoursePlacementRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async ofUser(userId: string) {
    const rows = await this.txHost.tx.coursePlacement.findMany({
      where: { userId },
      select: {
        space: true,
        key: true,
        intoSpace: true,
        intoKey: true,
        year: true,
      },
      orderBy: [{ space: 'asc' }, { key: 'asc' }],
    });
    return rows.map(
      ({ space, key, intoSpace, intoKey, year }): CoursePlacement => ({
        space,
        key,
        into: { space: intoSpace, key: intoKey },
        year,
      }),
    );
  }

  async set(userId: string, placement: CoursePlacement) {
    const { space, key, into, year } = placement;
    const columns = { intoSpace: into.space, intoKey: into.key, year };
    await this.txHost.tx.coursePlacement.upsert({
      where: { userId_space_key: { userId, space, key } },
      create: { userId, space, key, ...columns },
      update: columns,
    });
  }

  async remove(userId: string, { space, key }: CourseKey) {
    const { count } = await this.txHost.tx.coursePlacement.deleteMany({
      where: { userId, space, key },
    });
    return count > 0;
  }

  async removeAllOf(userId: string) {
    await this.txHost.tx.coursePlacement.deleteMany({ where: { userId } });
  }
}
