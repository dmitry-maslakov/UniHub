import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import type { Run as Row } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import type { RunView } from '../application/run-types.js';
import { RunActiveError } from '../domain/errors.js';
import { Run, type RunState, type RunStatus } from '../domain/run.js';

const toState = (row: Row): RunState => ({
  id: row.id,
  connectionId: row.connectionId,
  trigger: row.trigger,
  status: row.status,
  jobId: row.jobId,
  tokenHash: row.tokenHash,
  attempt: row.attempt,
  createdAt: row.createdAt,
  startedAt: row.startedAt,
  finishedAt: row.finishedAt,
  failCode: row.failCode,
  failScope: row.failScope,
  failMessage: row.failMessage,
  retryAfter: row.retryAfter,
});

const toRun = (row: Row) => Run.restore(toState(row));

const isUnique = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

// one waiting or going per connection: a partial unique index (the
// migration's Run_connectionId_active_key)
const ACTIVE: RunStatus[] = ['queued', 'running'];

// Runs in the Run table. A run's progress and the failure it reported are
// the run writer's columns (catalog's RunLog): saving a run leaves them.
@Injectable()
export class RunRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async add(run: Run) {
    const s = run.snapshot;
    try {
      await this.txHost.tx.run.create({
        data: {
          id: s.id,
          connectionId: s.connectionId,
          trigger: s.trigger,
          status: s.status,
          jobId: s.jobId,
          tokenHash: s.tokenHash,
          attempt: s.attempt,
          createdAt: s.createdAt,
          startedAt: s.startedAt,
        },
      });
    } catch (error) {
      if (isUnique(error)) throw new RunActiveError(s.connectionId);
      throw error;
    }
  }

  async find(id: string) {
    const row = await this.txHost.tx.run.findUnique({ where: { id } });
    return row && toRun(row);
  }

  async byTokenHash(tokenHash: string) {
    const row = await this.txHost.tx.run.findUnique({ where: { tokenHash } });
    return row && toRun(row);
  }

  async activeOf(connectionId: string) {
    const row = await this.txHost.tx.run.findFirst({
      where: { connectionId, status: { in: ACTIVE } },
    });
    return row && toRun(row);
  }

  async lastEnded(connectionId: string) {
    const row = await this.txHost.tx.run.findFirst({
      where: { connectionId, finishedAt: { not: null } },
      orderBy: { finishedAt: 'desc' },
    });
    return row && toRun(row);
  }

  // False, and nothing saved, when the run moved on since it was read as
  // `was`: it changed its status, or was taken again
  async save(run: Run, was: Readonly<RunState>) {
    const s = run.snapshot;
    const { count } = await this.txHost.tx.run.updateMany({
      where: { id: s.id, status: was.status, attempt: was.attempt },
      data: {
        status: s.status,
        tokenHash: s.tokenHash,
        attempt: s.attempt,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        // the hub's own words, when it failed the run; the writer's
        // otherwise
        ...(s.failMessage !== null && { failMessage: s.failMessage }),
      },
    });
    return count === 1;
  }

  async opened() {
    const rows = await this.txHost.tx.run.findMany({
      where: { status: 'running', jobId: null },
    });
    return rows.map(toRun);
  }

  async ofJobs() {
    const rows = await this.txHost.tx.run.findMany({
      where: {
        OR: [{ status: 'queued' }, { status: 'running', jobId: { not: null } }],
      },
    });
    return rows.map(toRun);
  }
}

const toView = (row: Row): RunView => ({
  ...toState(row),
  upserts: row.upserts,
  blobs: row.blobs,
  bytes: Number(row.bytes),
  expected: row.expected,
});

@Injectable()
export class RunHistory {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async ofConnection(connectionId: string, limit: number) {
    const rows = await this.txHost.tx.run.findMany({
      where: { connectionId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toView);
  }

  async recent({
    connectionId,
    status,
    limit,
  }: {
    connectionId?: string;
    status?: RunStatus;
    limit: number;
  }) {
    const rows = await this.txHost.tx.run.findMany({
      where: { connectionId, status },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toView);
  }
}
