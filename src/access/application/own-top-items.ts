import { Command, CommandBus, CommandHandler } from '@nestjs/cqrs';
import type { ICommandHandler } from '@nestjs/cqrs';
import {
  CourseSlug,
  LinkOwnTopItemCommand,
  type AcademicYear,
  type Slug,
} from '../../catalog/contracts.js';
import { NotReadableError } from './errors.js';
import { Readable } from './readable.js';

// A user's own top item (their uploads' folder) shown in a course they
// read (catalog's LinkOwnTopItemCommand): a course an admin made, one of
// the user's courses now. Any other course is one they can't read, told
// apart from none at all to no one (NotReadableError). Catalog checks the
// item is a top item of theirs
export class ShowOwnTopItemCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly itemId: string,
    public readonly course: Slug,
    public readonly year: AcademicYear | null,
  ) {
    super();
  }
}

@CommandHandler(ShowOwnTopItemCommand)
export class ShowOwnTopItemHandler implements ICommandHandler<ShowOwnTopItemCommand> {
  constructor(
    private readonly readable: Readable,
    private readonly commands: CommandBus,
  ) {}

  async execute({ userId, itemId, course, year }: ShowOwnTopItemCommand) {
    const { course: read } = await this.readable.course(
      userId,
      CourseSlug.parse(course),
    );
    // a top item no course links is a course of its own, no admin's
    if (read.id === null) throw new NotReadableError('course');
    await this.commands.execute(
      new LinkOwnTopItemCommand(userId, itemId, course, year),
    );
  }
}
