import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { CoursePlacing } from '../../access/contracts.js';
import {
  AcademicYear,
  CourseSlug,
  OwnReads,
  RunWriter,
} from '../../catalog/contracts.js';
import { OwnConnections } from '../../connections/contracts.js';
import { UserRuns } from '../../runs/contracts.js';
import { UPLOADS, type Entry } from '../domain/tree.js';
import {
  UploadCourses,
  UploadRuns,
  UploadSpaces,
  UploadTree,
  type OwnSpace,
  type Writes,
} from '../application/ports.js';

// uploads' ports over the other modules and the run writer

@Injectable()
export class OwnUploadSpaces extends UploadSpaces {
  constructor(private readonly own: OwnConnections) {
    super();
  }

  of(userId: string) {
    return this.own.of(userId, UPLOADS);
  }

  ensure(userId: string) {
    return this.own.ensure(userId, UPLOADS);
  }
}

@Injectable()
export class OwnUploadTree extends UploadTree {
  constructor(private readonly reads: OwnReads) {
    super();
  }

  item(connectionId: string, by: { itemId: string } | { key: string }) {
    return this.reads.item(connectionId, by);
  }

  subtree(connectionId: string, itemId: string) {
    return this.reads.subtree(connectionId, itemId);
  }

  // a user with no connection yet uses none of a quota they have whole
  usage(space: OwnSpace | null) {
    return this.reads.usage(space?.id ?? '', space?.space ?? '');
  }
}

// a run of the user's connection, writing through the catalog's RunWriter
// with the run's RunCtx
@Injectable()
export class WriterUploadRuns extends UploadRuns {
  constructor(
    private readonly runs: UserRuns,
    private readonly writer: RunWriter,
  ) {
    super();
  }

  run<T>(connectionId: string, write: (writes: Writes) => Promise<T>) {
    return this.runs.run(connectionId, (ctx) =>
      write({
        upsert: (entries: readonly Entry[]) => this.writer.upsert(ctx, entries),
        remove: (keys) => this.writer.remove(ctx, keys),
        putBlob: async (contentId: string, bytes: Readable, sha: string) => {
          await this.writer.putBlob(ctx, contentId, bytes, sha);
        },
      }),
    );
  }
}

@Injectable()
export class PlacedUploadCourses extends UploadCourses {
  constructor(private readonly placing: CoursePlacing) {
    super();
  }

  // a top folder is a course of the user's own: placed in the course, as
  // any of theirs is (README, Course placement); the course and year as the
  // route checked them
  async show(
    userId: string,
    itemId: string,
    course: string,
    year: number | null,
  ) {
    await this.placing.place(
      userId,
      itemId,
      CourseSlug.parse(course),
      year === null ? null : AcademicYear.parse(year),
    );
  }

  async stop(userId: string, itemId: string) {
    await this.placing.place(userId, itemId, null, null);
  }
}
