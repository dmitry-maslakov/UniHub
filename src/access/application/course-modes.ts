import { Injectable } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { CourseSlug } from '../../catalog/contracts.js';
import {
  ResetCourseModeCommand,
  SetCourseModeCommand,
  type CourseMode,
} from '../../connections/contracts.js';
import { NothingToSetError } from './errors.js';
import { Readable } from './readable.js';

// Where a user finds a course of theirs (README, Course modes), by its slug
// as they see it: every top item in it is set, by its space and key, which
// connections keeps. A mode is never access: a course in any of them is
// read as before by every route, search and MCP.
@Injectable()
export class CourseModes {
  constructor(
    private readonly readable: Readable,
    private readonly commands: CommandBus,
  ) {}

  // NothingToSetError for a course with no top item
  async set(userId: string, slug: CourseSlug, mode: CourseMode) {
    const tops = await this.topsOf(userId, slug);
    if (!tops.length) throw new NothingToSetError();
    await this.commands.execute(new SetCourseModeCommand(userId, tops, mode));
  }

  // back to the default of how each top item is read
  async reset(userId: string, slug: CourseSlug) {
    await this.commands.execute(
      new ResetCourseModeCommand(userId, await this.topsOf(userId, slug)),
    );
  }

  private async topsOf(userId: string, slug: CourseSlug) {
    const { course } = await this.readable.course(userId, slug);
    return course.tops.map(({ space, key }) => ({ space, key }));
  }
}
