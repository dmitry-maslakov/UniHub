import { Injectable } from '@nestjs/common';
import type { AcademicYear, CourseSlug } from '../../catalog/contracts.js';
import {
  CoursePlacements,
  type CoursePlacement,
} from '../../connections/contracts.js';
import { IntoItselfError, NotReadableError, TooDeepError } from './errors.js';
import { keyOf, MAX_STEPS } from './grouping.js';
import { Readable } from './readable.js';

// A course of the user's own (a top item) shown in another course they
// read, by its slug as they see it, for them alone (README, Course
// placement); `into` null takes it out again, and `year` is the year it's
// shown for there. A top item or a course the user doesn't read is one
// they can't tell from none at all (NotReadableError); and a course can't
// go into itself, or into one that would come back to it (IntoItselfError),
// nor at the end of a chain longer than is followed (TooDeepError). The
// target is the top item it is (an anchor), followed wherever that goes.
// Connections keeps it; it changes no access.
@Injectable()
export class CoursePlacing {
  constructor(
    private readonly readable: Readable,
    private readonly placements: CoursePlacements,
  ) {}

  async place(
    userId: string,
    topItemId: string,
    into: CourseSlug | null,
    year: AcademicYear | null,
  ) {
    const { placements, courses } = await this.readable.placing(userId);
    const now = courses(placements);
    const top = now
      .flatMap(({ tops }) => tops)
      .find(({ itemId }) => itemId === topItemId);
    if (!top) throw new NotReadableError('course');
    const placed = { space: top.space, key: top.key };
    if (into === null) {
      await this.placements.remove(userId, placed);
      return;
    }

    const target = now.find(({ slug }) => slug === into);
    // a course of its own is the top item that is it, not one placed in it
    const anchor = target?.tops.find(({ placedBy }) => placedBy === null);
    if (!anchor) throw new NotReadableError('course');
    if (anchor.itemId === topItemId) throw new IntoItselfError();
    const placement: CoursePlacement = {
      ...placed,
      into: { space: anchor.space, key: anchor.key },
      year,
    };
    // where it would be: elsewhere only through a course placed in it, or
    // a chain too long
    const after = courses([
      ...placements.filter((p) => keyOf(p) !== keyOf(placed)),
      placement,
    ]);
    if (
      !after
        .find(({ slug }) => slug === into)
        ?.tops.some(({ itemId }) => itemId === topItemId)
    ) {
      const cut = after
        .flatMap(({ tops }) => tops)
        .find(({ itemId }) => itemId === topItemId)?.cut;
      throw cut === 'too-deep'
        ? new TooDeepError(MAX_STEPS)
        : new IntoItselfError();
    }
    await this.placements.set(userId, placement);
  }
}
