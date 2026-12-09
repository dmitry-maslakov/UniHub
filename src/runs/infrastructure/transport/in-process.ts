import { Readable } from 'node:stream';
import type { BlobData } from '@app/connector-kit';
import {
  HubRefusedError,
  RunContext,
  type RunConnection,
  type RunOptions,
  type RunPort,
} from '@app/plugin-sdk';
import { RunWriter, type RunCtx } from '../../../catalog/contracts.js';
import { RunAccess } from '../../application/run-access.js';
import { hubReasonOfDomain } from './errors.js';

// What a built-in connector writes with (connectors-v3.md, §8): the same
// RunContext a connector over the network gets, over RunWriter directly in
// place of a client, so the rules and the refusals are the same ones.

const bytesOf = (data: BlobData) =>
  data instanceof Uint8Array
    ? Readable.from([
        Buffer.from(data.buffer, data.byteOffset, data.byteLength),
      ])
    : Readable.from(data);

// a refusal of the hub as the sdk's HubRefusedError, as the kit's client
// makes it from the wire; any other error as it came
async function refused<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = hubReasonOfDomain(error);
    if (!reason) throw error;
    throw new HubRefusedError(reason, (error as Error).message, {
      cause: error,
    });
  }
}

// The hub's calls of one run, as the sdk's RunPort has them. Each call
// renews the run's lease first, as a token's call does over the network: a
// run whose lease ran out, or was taken over, is refused (RUN_LOST).
export function inProcessPort(
  writer: RunWriter,
  access: RunAccess,
  run: RunCtx,
): RunPort {
  const refusals = <T>(call: () => Promise<T>) =>
    refused(async () => {
      await access.renew(run);
      return call();
    });
  return {
    upsert: (items) => refusals(() => writer.upsert(run, items)),
    remove: (keys) => refusals(() => writer.remove(run, keys)),
    complete: (scope) => refusals(() => writer.complete(run, scope)),
    have: (contentIds) =>
      refusals(
        async () =>
          new Map(
            (await writer.have(run, contentIds)).map((a) => [
              a.contentId,
              a.state,
            ]),
          ),
      ),
    putBlob: (contentId, data) =>
      refusals(
        async () => (await writer.putBlob(run, contentId, bytesOf(data))).hash,
      ),
    haveSet: (setId) =>
      refusals(async () => (await writer.haveSet(run, setId)) === 'known'),
    useSet: (scope, setId) => refusals(() => writer.useSet(run, scope, setId)),
    fail: ({ scope, kind, retryAfter, message }) =>
      refusals(() =>
        writer.fail(run, {
          scope,
          code: kind,
          retryAfter:
            retryAfter === undefined
              ? undefined
              : new Date(Date.now() + retryAfter * 1000),
          message,
        }),
      ),
    finish: ({ state, expected, partial, facts }) =>
      refusals(async () => {
        if (expected !== undefined) await access.expectState(run, expected);
        await writer.finish(run, {
          state,
          partial,
          tokenExpiresAt: facts?.tokenExpiresAt,
          unchanged: facts?.unchanged,
        });
      }),
  };
}

// The run of a built-in connector: its connection as the grant gave it, its
// writes as `run`. Stops with `signal`.
export function inProcessRun(
  writer: RunWriter,
  access: RunAccess,
  run: RunCtx,
  connection: RunConnection,
  signal: AbortSignal,
  options?: RunOptions,
) {
  return new RunContext(
    connection,
    inProcessPort(writer, access, run),
    signal,
    options,
  );
}
