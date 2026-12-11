import { Command } from '@nestjs/cqrs';
import type {
  AcademicYear,
  CourseName,
  Slug,
  TopItemKey,
} from '../domain/values.js';

// What admins ask of catalog: courses, and which top items they're made of.
// What runs write goes through RunWriter (run-writer.ts), not commands; a
// user's own course shown in another is theirs alone, connections'
// CoursePlacement.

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
