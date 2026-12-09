import { Command } from '@nestjs/cqrs';
import type { PortalRef } from '../domain/portal-ref.js';
import type { AcademicYear, CourseName, Slug } from '../domain/values.js';

// What admins ask of catalog: courses, and which top items they're made of.
// What runs write goes through RunWriter (run-writer.ts), not commands.

export class CreateCourseCommand extends Command<{ id: string }> {
  constructor(
    public readonly slug: Slug,
    public readonly name: CourseName,
  ) {
    super();
  }
}

// a portal course that is linked already moves to this course; one the hub
// has nothing of yet is linked all the same
export class LinkPortalCourseCommand extends Command<void> {
  constructor(
    public readonly course: Slug,
    public readonly portalCourse: PortalRef,
    public readonly year: AcademicYear | null,
  ) {
    super();
  }
}

// unlinking one the hub has nothing of changes nothing
export class UnlinkPortalCourseCommand extends Command<{ changed: boolean }> {
  constructor(public readonly portalCourse: PortalRef) {
    super();
  }
}
