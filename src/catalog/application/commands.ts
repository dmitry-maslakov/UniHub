import { Command } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import type {
  AcademicYear,
  CourseName,
  Slug,
  TopItemKey,
} from '../domain/values.js';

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

// What the lifecycle asks of processing (lifecycle.ts): take away what was
// made of these bytes, which nothing refers to any longer. It runs in the
// transaction of the one that asks, and taking away what isn't there is
// harmless.
export class DropDerivedContentCommand extends Command<void> {
  constructor(public readonly hashes: readonly ContentHash[]) {
    super();
  }
}
