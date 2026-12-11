import { Command, CommandBus, CommandHandler } from '@nestjs/cqrs';
import type { ICommandHandler } from '@nestjs/cqrs';
import type { AcademicYear, CourseSlug } from '../../catalog/contracts.js';
import {
  RemoveCoursePlacementCommand,
  SetCoursePlacementCommand,
  type CoursePlacement,
} from '../../connections/contracts.js';
import {
  AdminLinkedError,
  IntoItselfError,
  NotReadableError,
  TooDeepError,
} from './errors.js';
import { keyOf, MAX_STEPS } from './grouping.js';
import { Readable } from './readable.js';

// A course of the user's own (a top item no admin linked) shown in another
// course they read, by its slug as they see it, for them alone (README,
// Course placement); `into` null takes it out again, and `year` is the year
// it's shown for there. A top item or a course the user doesn't read is one
// they can't tell from none at all (NotReadableError); one an admin linked
// stays in the admin's course (AdminLinkedError), though a placement made
// before may be taken out; and a course can't go into itself, or into one
// that would come back to it (IntoItselfError), nor at the end of a chain
// longer than is followed (TooDeepError). An admin's course is the
// target by its id, any other by the top item it is (an anchor), followed
// wherever that goes. Connections keeps it; it changes no access.
export class PlaceCourseCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly topItemId: string,
    public readonly into: CourseSlug | null,
    public readonly year: AcademicYear | null,
  ) {
    super();
  }
}

@CommandHandler(PlaceCourseCommand)
export class PlaceCourseHandler implements ICommandHandler<PlaceCourseCommand> {
  constructor(
    private readonly readable: Readable,
    private readonly commands: CommandBus,
  ) {}

  async execute({ userId, topItemId, into, year }: PlaceCourseCommand) {
    const { placements, courses } = await this.readable.placing(userId);
    const now = courses(placements);
    const top = now
      .flatMap(({ tops }) => tops)
      .find(({ itemId }) => itemId === topItemId);
    if (!top) throw new NotReadableError('course');
    const placed = { space: top.space, key: top.key };
    if (into === null) {
      await this.commands.execute(
        new RemoveCoursePlacementCommand(userId, placed),
      );
      return;
    }
    if (top.placedBy === 'admin') throw new AdminLinkedError();

    const target = now.find(({ slug }) => slug === into);
    // a course of its own is the top item that is it, not one placed in it
    const anchor = target?.tops.find(({ placedBy }) => placedBy === null);
    if (!target || (target.id === null && !anchor))
      throw new NotReadableError('course');
    if (anchor?.itemId === topItemId) throw new IntoItselfError();
    const placement: CoursePlacement = {
      ...placed,
      into:
        target.id !== null
          ? { courseId: target.id }
          : { anchor: { space: anchor!.space, key: anchor!.key } },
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
    await this.commands.execute(
      new SetCoursePlacementCommand(userId, placement),
    );
  }
}
