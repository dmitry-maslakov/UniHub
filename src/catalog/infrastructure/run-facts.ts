import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { Json } from '@app/kernel';
import { jsonInput } from '../../platform/database/json-input.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import type { FailInput } from '../domain/run/finish.js';

// What a run's writes change outside catalog's tables: its connection
// (connections') and its row of history (runs'), in the run's transaction.
// A few columns only; the modules that own the tables may take them over.

@Injectable()
export class ConnectionFacts {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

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
export class RunLog {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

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
