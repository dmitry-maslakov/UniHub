import { create } from '@bufbuild/protobuf';
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ContentState,
  failCodeOf,
  hubReasonOf,
  ItemSchema,
  type HubClient,
  type RunGrant,
} from '@app/connector-kit';
import type { Json } from '@app/kernel';
import type {
  ContentState as State,
  RunConnection,
  RunItem,
  RunPort,
} from './connector.js';
import { HubRefusedError } from './errors.js';
import { RunContext, type RunOptions } from './run.js';

// A run of a connector outside the hub, over connector-kit's client: the
// same RunContext a built-in connector gets.

const STATES: Record<ContentState, State> = {
  [ContentState.UNSPECIFIED]: 'missing',
  [ContentState.HAVE]: 'have',
  [ContentState.MISSING]: 'missing',
  [ContentState.DOWNLOADING]: 'downloading',
};

const json = (value: Json | undefined) =>
  value === undefined ? undefined : JSON.stringify(value);

export const itemOf = (item: RunItem) =>
  create(ItemSchema, {
    key: item.key,
    parent: item.parent,
    type: item.type,
    title: item.title,
    url: item.url,
    mime: item.mime,
    size: item.size === undefined ? undefined : BigInt(item.size),
    publishedAt: item.publishedAt && timestampFromDate(item.publishedAt),
    updatedAt: item.updatedAt && timestampFromDate(item.updatedAt),
    metaJson: json(item.meta),
    attrsJson: json(item.attrs),
    text: item.text,
    contentId: item.contentId,
  });

// a refusal of the hub as the sdk's error, any other as it came
async function refusals<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = hubReasonOf(error);
    if (!reason) throw error;
    throw new HubRefusedError(reason, (error as Error).message, {
      cause: error,
    });
  }
}

// The hub's calls of a run, over a client that carries the run's token
export function hubClientPort(client: HubClient): RunPort {
  const { rpc } = client;
  return {
    upsert: (items) =>
      refusals(async () => {
        await rpc.upsert({ items: items.map(itemOf) });
      }),
    remove: (keys) =>
      refusals(async () => {
        await rpc.remove({ keys });
      }),
    complete: (scope) =>
      refusals(async () => {
        await rpc.complete({ scope });
      }),
    have: (contentIds) =>
      refusals(async () => {
        const { answers } = await rpc.have({ contentIds });
        return new Map(answers.map((a) => [a.contentId, STATES[a.state]]));
      }),
    putBlob: (contentId, data) =>
      refusals(() => client.putBlob(contentId, data)),
    haveSet: (setId) =>
      refusals(async () => (await rpc.haveSet({ setId })).known),
    useSet: (scope, setId) =>
      refusals(async () => {
        await rpc.useSet({ scope, setId });
      }),
    fail: ({ scope, kind, retryAfter, message }) =>
      refusals(async () => {
        await rpc.fail({
          scope,
          code: failCodeOf(kind),
          retryAfterSeconds: retryAfter,
          message,
        });
      }),
    finish: ({ state, expected, partial, facts }) =>
      refusals(async () => {
        await rpc.finish({
          stateJson: JSON.stringify(state),
          expected,
          partial,
          sourceFacts: {
            tokenExpiresAt:
              facts?.tokenExpiresAt && timestampFromDate(facts.tokenExpiresAt),
            unchanged: facts?.unchanged,
          },
        });
      }),
  };
}

const parsed = <T>(text: string, empty: T): T =>
  text ? (JSON.parse(text) as T) : empty;

// the connection a grant names, its JSON read
export function connectionOf(grant: RunGrant): RunConnection {
  const c = grant.connection;
  if (!c) throw new Error(`run ${grant.runId} came without its connection`);
  return {
    id: c.id,
    kind: c.kind,
    settings: parsed(c.settingsJson, {}),
    secrets: parsed(c.secretsJson, {}),
    state: parsed<Json | null>(c.stateJson, null),
  };
}

// The run a grant gives, over a client made with its token. Its signal
// aborts with `signal`, and at the grant's deadline
export function runOfGrant(
  grant: RunGrant,
  client: HubClient,
  signal: AbortSignal,
  options?: RunOptions,
) {
  const signals = [signal];
  if (grant.deadline) {
    const left = timestampDate(grant.deadline).getTime() - Date.now();
    signals.push(AbortSignal.timeout(Math.max(0, left)));
  }
  return new RunContext(
    connectionOf(grant),
    hubClientPort(client),
    AbortSignal.any(signals),
    options,
  );
}
