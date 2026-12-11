import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import type { CourseKey } from '../domain/course-settings.js';
import {
  CoursePlacementRepository,
  type CoursePlacement,
} from '../domain/course-placements.js';

interface Row {
  space: string;
  key: string;
  intoCourseId: string | null;
  intoSpace: string | null;
  intoKey: string | null;
  year: number | null;
}

// the table's one target of the two (its CHECK says there's exactly one)
const placementOf = ({
  space,
  key,
  intoCourseId,
  intoSpace,
  intoKey,
  year,
}: Row): CoursePlacement => ({
  space,
  key,
  into:
    intoCourseId !== null
      ? { courseId: intoCourseId }
      : { anchor: { space: intoSpace!, key: intoKey! } },
  year,
});

const columnsOf = ({ into, year }: CoursePlacement) =>
  'courseId' in into
    ? { intoCourseId: into.courseId, intoSpace: null, intoKey: null, year }
    : {
        intoCourseId: null,
        intoSpace: into.anchor.space,
        intoKey: into.anchor.key,
        year,
      };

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
        intoCourseId: true,
        intoSpace: true,
        intoKey: true,
        year: true,
      },
      orderBy: [{ space: 'asc' }, { key: 'asc' }],
    });
    return rows.map(placementOf);
  }

  async set(userId: string, placement: CoursePlacement) {
    const { space, key } = placement;
    const columns = columnsOf(placement);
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
