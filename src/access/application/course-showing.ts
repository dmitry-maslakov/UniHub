import { Injectable } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { CourseSlug } from '../../catalog/contracts.js';
import {
  HideCoursesCommand,
  UnhideCoursesCommand,
} from '../../connections/contracts.js';
import { Readable } from './readable.js';

// A course hidden from the user's courses and shown among them again
// (README, Hidden courses), by its slug as the user sees it: every top item
// in it is, by its space and key, which connections keeps. Hiding is a
// convenience, never access: the course is read as before by every route,
// search and MCP.
@Injectable()
export class CourseShowing {
  constructor(
    private readonly readable: Readable,
    private readonly commands: CommandBus,
  ) {}

  async hide(userId: string, slug: CourseSlug) {
    await this.commands.execute(
      new HideCoursesCommand(userId, await this.topsOf(userId, slug)),
    );
  }

  async show(userId: string, slug: CourseSlug) {
    await this.commands.execute(
      new UnhideCoursesCommand(userId, await this.topsOf(userId, slug)),
    );
  }

  private async topsOf(userId: string, slug: CourseSlug) {
    const { course } = await this.readable.course(userId, slug);
    return course.tops.map(({ space, key }) => ({ space, key }));
  }
}
