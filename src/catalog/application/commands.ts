import { Command } from '@nestjs/cqrs';
import type {
  AcademicYear,
  CourseName,
  Slug,
  TopItemKey,
} from '../domain/values.js';

// What admins ask of catalog: courses, and which top items they're made of;
// and what a user asks of their own top items. What runs write goes through
// RunWriter (run-writer.ts), not commands.

export class CreateCourseCommand extends Command<{ id: string }> {
  constructor(
    public readonly slug: Slug,
    public readonly name: CourseName,
  ) {
    super();
  }
}

// a top item that is linked already moves to this course; one no connector
// has reported yet is linked all the same
export class LinkTopItemCommand extends Command<void> {
  constructor(
    public readonly course: Slug,
    public readonly top: TopItemKey,
    public readonly year: AcademicYear | null,
  ) {
    super();
  }
}

// unlinking one that isn't linked changes nothing
export class UnlinkTopItemCommand extends Command<{ changed: boolean }> {
  constructor(public readonly top: TopItemKey) {
    super();
  }
}

// A user's own top item (of a space of a connection they own, a personal
// connector's: their uploads' folder, say) shown in an existing course, by
// its Item id, as an admin's link would; linked elsewhere, it moves. It
// shows to that user alone. NotOwnTopItemError for any other item. Which
// courses to offer the user is the caller's to say
export class LinkOwnTopItemCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly itemId: string,
    public readonly course: Slug,
    public readonly year: AcademicYear | null,
  ) {
    super();
  }
}

// the same, taken out of its course; changed false if it was in none
export class UnlinkOwnTopItemCommand extends Command<{ changed: boolean }> {
  constructor(
    public readonly userId: string,
    public readonly itemId: string,
  ) {
    super();
  }
}
