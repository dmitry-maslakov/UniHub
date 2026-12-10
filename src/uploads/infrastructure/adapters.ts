import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ShowOwnTopItemCommand } from '../../access/contracts.js';
import {
  AcademicYear,
  OwnItemQuery,
  OwnSubtreeQuery,
  OwnUsageQuery,
  RunWriter,
  Slug,
  UnlinkOwnTopItemCommand,
} from '../../catalog/contracts.js';
import {
  EnsureOwnConnectionCommand,
  OwnConnectionQuery,
} from '../../connections/contracts.js';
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

// uploads' ports over the buses and the run writer

@Injectable()
export class CqrsUploadSpaces extends UploadSpaces {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
  ) {
    super();
  }

  of(userId: string) {
    return this.queries.execute(new OwnConnectionQuery(userId, UPLOADS));
  }

  ensure(userId: string) {
    return this.commands.execute(
      new EnsureOwnConnectionCommand(userId, UPLOADS),
    );
  }
}

@Injectable()
export class CqrsUploadTree extends UploadTree {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  item(connectionId: string, by: { itemId: string } | { key: string }) {
    return this.queries.execute(new OwnItemQuery(connectionId, by));
  }

  subtree(connectionId: string, itemId: string) {
    return this.queries.execute(new OwnSubtreeQuery(connectionId, itemId));
  }

  // a user with no connection yet uses none of a quota they have whole
  usage(space: OwnSpace | null) {
    return this.queries.execute(
      new OwnUsageQuery(space?.id ?? '', space?.space ?? ''),
    );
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
export class CqrsUploadCourses extends UploadCourses {
  constructor(private readonly commands: CommandBus) {
    super();
  }

  // the course and year as the route checked them
  async show(
    userId: string,
    itemId: string,
    course: string,
    year: number | null,
  ) {
    await this.commands.execute(
      new ShowOwnTopItemCommand(
        userId,
        itemId,
        Slug.parse(course),
        year === null ? null : AcademicYear.parse(year),
      ),
    );
  }

  async stop(userId: string, itemId: string) {
    return (
      await this.commands.execute(new UnlinkOwnTopItemCommand(userId, itemId))
    ).changed;
  }
}
