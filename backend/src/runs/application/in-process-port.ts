import { Readable } from 'node:stream';
import { ErrorReason, type HubReason } from '@app/connector-kit';
import {
  HubRefusedError,
  type BlobData,
  type ContentState,
  type FailInput,
  type FinishInput,
  type RunItem,
  type RunPort,
} from '@app/plugin-sdk';
import type { RunWriter } from '../../catalog/contracts.js';
import type { RunSession, RunSessions } from './run-sessions.js';

// A refusal of the writer, by a reason of the contract's (UNKNOWN_PARENT,
// QUOTA, …), as a connector over the network would get it: the sdk's
// HubRefusedError. Any other error as it came
async function refusals<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason;
    if (
      typeof reason === 'string' &&
      reason !== 'UNSPECIFIED' &&
      reason in ErrorReason
    )
      throw new HubRefusedError(reason as HubReason, (error as Error).message, {
        cause: error,
      });
    throw error;
  }
}

const SECOND = 1_000;

// A built-in connector's run calls the hub in process: the same writes a
// transport makes for a connector over the network, by the run's session,
// with the same refusals
export class InProcessRunPort implements RunPort {
  constructor(
    private readonly writer: RunWriter,
    private readonly sessions: RunSessions,
    private readonly session: RunSession,
  ) {}

  private get ctx() {
    return this.session.ctx;
  }

  upsert(items: RunItem[]) {
    return refusals(() => this.writer.upsert(this.ctx, items));
  }

  remove(keys: string[]) {
    return refusals(() => this.writer.remove(this.ctx, keys));
  }

  complete(scope: string) {
    return refusals(() => this.writer.complete(this.ctx, scope));
  }

  have(contentIds: string[]) {
    return refusals(async () => {
      const answers = await this.writer.have(this.ctx, contentIds);
      return new Map<string, ContentState>(
        answers.map((a) => [a.contentId, a.state]),
      );
    });
  }

  putBlob(contentId: string, data: BlobData) {
    return refusals(async () => {
      const bytes =
        data instanceof Uint8Array
          ? Readable.from([data])
          : Readable.from(data);
      return (await this.writer.putBlob(this.ctx, contentId, bytes)).hash;
    });
  }

  haveSet(setId: string) {
    return refusals(
      async () => (await this.writer.haveSet(this.ctx, setId)) === 'known',
    );
  }

  useSet(scope: string, setId: string) {
    return refusals(() => this.writer.useSet(this.ctx, scope, setId));
  }

  fail({ scope, kind, retryAfter, message }: FailInput) {
    return refusals(() =>
      this.writer.fail(this.ctx, {
        scope,
        code: kind,
        retryAfter:
          retryAfter === undefined
            ? undefined
            : new Date(Date.now() + retryAfter * SECOND),
        message,
      }),
    );
  }

  finish({ state, expected, partial, facts }: FinishInput) {
    return refusals(() =>
      this.sessions.finish(this.session, {
        state,
        partial,
        expectedState: expected,
        tokenExpiresAt: facts?.tokenExpiresAt,
        unchanged: facts?.unchanged,
      }),
    );
  }
}
