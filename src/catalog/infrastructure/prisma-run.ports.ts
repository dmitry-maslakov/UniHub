import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { Json } from '@app/kernel';
import { jsonInput } from '../../platform/database/json-input.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { ConnectionFacts, RunLog } from '../application/run.ports.js';
import type { FailInput } from '../domain/run/finish.js';

// RunWriter's ports on connections' and runs' tables, in the run's
// transaction. They write a few columns only; the modules that own the
// tables (connections, runs) may take them over.

@Injectable()
export class PrismaConnectionFacts extends ConnectionFacts {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async reject(connectionId: string) {
    await this.txHost.tx.connection.updateMany({
      where: { id: connectionId },
      data: { status: 'rejected', epoch: { increment: 1 } },
    });
  }

  async touch(connectionId: string) {
    await this.txHost.tx.connection.updateMany({
      where: { id: connectionId },
      data: { epoch: { increment: 1 } },
    });
  }

  async finished(
    connectionId: string,
    { state, expiresAt }: { state: Json; expiresAt?: Date },
  ) {
    await this.txHost.tx.connection.updateMany({
      where: { id: connectionId },
      data: {
        state: jsonInput(state),
        ...(expiresAt && { expiresAt }),
        epoch: { increment: 1 },
      },
    });
  }
}

@Injectable()
export class PrismaRunLog extends RunLog {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async count(
    runId: string,
    {
      upserts = 0,
      blobs = 0,
      bytes = 0,
    }: {
      upserts?: number;
      blobs?: number;
      bytes?: number;
    },
  ) {
    await this.txHost.tx.run.updateMany({
      where: { id: runId },
      data: {
        upserts: { increment: upserts },
        blobs: { increment: blobs },
        bytes: { increment: BigInt(bytes) },
      },
    });
  }

  async failed(runId: string, fail: FailInput) {
    await this.txHost.tx.run.updateMany({
      where: { id: runId },
      data: {
        failCode: fail.code,
        failScope: fail.scope || null,
        failMessage: fail.message ?? null,
        retryAfter: fail.retryAfter ?? null,
      },
    });
  }

  async finished(runId: string, { expected }: { expected?: number }) {
    if (expected !== undefined)
      await this.txHost.tx.run.updateMany({
        where: { id: runId },
        data: { expected },
      });
  }
}
