import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { CourseLink } from '../domain/course-link/course-link.js';
import { CourseLinkRepository } from '../domain/course-link/course-link.repository.js';
import { ownedBy, OwnTopItems } from '../domain/course-link/own-top-items.js';
import { Course } from '../domain/course/course.js';
import { CourseRepository } from '../domain/course/course.repository.js';
import {
  CourseSlugTakenError,
  NotOwnTopItemError,
  UnknownCourseError,
} from '../domain/errors.js';
import {
  CreateCourseCommand,
  LinkOwnTopItemCommand,
  LinkTopItemCommand,
  UnlinkOwnTopItemCommand,
  UnlinkTopItemCommand,
} from './commands.js';

@CommandHandler(CreateCourseCommand)
export class CreateCourseHandler implements ICommandHandler<CreateCourseCommand> {
  constructor(private readonly courses: CourseRepository) {}

  async execute({ slug, name }: CreateCourseCommand) {
    const course = Course.create(slug, name);
    if (!(await this.courses.add(course))) throw new CourseSlugTakenError(slug);
    return { id: course.id };
  }
}

// An admin's link names a top item by its space and key whether the hub has
// it or not, and answers the same either way: what users' own connections
// hold is theirs to know, not an admin's. One nothing reported yet links
// nothing anyone reads until a connection reports it.
@CommandHandler(LinkTopItemCommand)
export class LinkTopItemHandler implements ICommandHandler<LinkTopItemCommand> {
  constructor(
    private readonly courses: CourseRepository,
    private readonly links: CourseLinkRepository,
  ) {}

  async execute({ course: slug, top, year }: LinkTopItemCommand) {
    const course = await this.courses.findBySlug(slug);
    if (!course) throw new UnknownCourseError(slug);
    await this.links.save(CourseLink.of(top, course, year));
  }
}

@CommandHandler(UnlinkTopItemCommand)
export class UnlinkTopItemHandler implements ICommandHandler<UnlinkTopItemCommand> {
  constructor(private readonly links: CourseLinkRepository) {}

  async execute({ top }: UnlinkTopItemCommand) {
    return { changed: await this.links.remove(top) };
  }
}

// the item, if it is a top item of the user's own; NotOwnTopItemError else
async function ownTop(items: OwnTopItems, userId: string, itemId: string) {
  const item = await items.find(itemId);
  if (!item || !ownedBy(item, userId)) throw new NotOwnTopItemError(itemId);
  return item.top;
}

@CommandHandler(LinkOwnTopItemCommand)
export class LinkOwnTopItemHandler implements ICommandHandler<LinkOwnTopItemCommand> {
  constructor(
    private readonly items: OwnTopItems,
    private readonly courses: CourseRepository,
    private readonly links: CourseLinkRepository,
  ) {}

  async execute({ userId, itemId, course: slug, year }: LinkOwnTopItemCommand) {
    const top = await ownTop(this.items, userId, itemId);
    const course = await this.courses.findBySlug(slug);
    if (!course) throw new UnknownCourseError(slug);
    await this.links.save(CourseLink.of(top, course, year));
  }
}

@CommandHandler(UnlinkOwnTopItemCommand)
export class UnlinkOwnTopItemHandler implements ICommandHandler<UnlinkOwnTopItemCommand> {
  constructor(
    private readonly items: OwnTopItems,
    private readonly links: CourseLinkRepository,
  ) {}

  async execute({ userId, itemId }: UnlinkOwnTopItemCommand) {
    const top = await ownTop(this.items, userId, itemId);
    return { changed: await this.links.remove(top) };
  }
}
