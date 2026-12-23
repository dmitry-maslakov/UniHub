import { AsyncLocalStorage } from 'node:async_hooks';
import axios from 'axios';
import { stableHash, type FailKind } from '@app/connector-kit';
import type { Json } from '@app/kernel';
import type {
  BlobData,
  ConnectsSource,
  ContentState,
  RunConnection,
  RunItem,
  RunPort,
} from './connector.js';
import { RateLimitedError, SourceError } from './errors.js';
import { retryAfterOf } from './http.js';
import { OutOfBudgetError, RequestFailedError } from './site-client.js';

// What a run of a connection writes to the hub (connectors-v3.md, sections 4,
// 6 and 7), with the helpers every connector would otherwise write again:
// scopes that say Complete only when their list was whole, a batcher of
// Upsert, content sent only when the hub lacks it, sets, and the mapping of
// a source's errors to Fail.

// What a source's error says, in the contract's words: a Fail, or that the
// run did not see it all (`partial`). undefined for an error that says
// nothing of the source (a bug, an abort), which ends the run.
export type SourceVerdict =
  { kind: FailKind; retryAfter?: number; message: string } | 'partial';

export function verdictOf(error: unknown): SourceVerdict | undefined {
  if (error instanceof RateLimitedError)
    return {
      kind: error.kind,
      retryAfter: error.retryAfter,
      message: error.message,
    };
  if (error instanceof SourceError)
    return { kind: error.kind, message: error.message };
  // the run's budget is spent: what is left was not seen, not gone
  if (error instanceof OutOfBudgetError) return 'partial';
  if (error instanceof RequestFailedError)
    return { kind: 'down', message: error.message };
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    // the path alone: a query may carry a token
    const where = error.config?.url
      ? new URL(error.config.url, 'http://x').pathname
      : '';
    const message = `${where}: ${status ?? error.code ?? 'no answer'}`;
    if (status === undefined) {
      // cancelled by the run's signal: the run is over, not the source down
      return axios.isCancel(error) ? undefined : { kind: 'down', message };
    }
    if (status === 401) return { kind: 'auth', message };
    if (status === 403) return { kind: 'forbidden', message };
    if (status === 404 || status === 410) return { kind: 'not_found', message };
    if (status === 429)
      return {
        kind: 'rate_limited',
        retryAfter: retryAfterOf(error.response?.headers['retry-after']),
        message,
      };
    if (status >= 500) return { kind: 'down', message };
  }
  return undefined;
}

// a scope being listed, and whether something under it failed
interface Frame {
  key: string;
  spoiled: boolean;
  parent?: Frame;
}

export interface RunOptions {
  // the most items sent in one Upsert
  batch?: number;
}

// 'refused': the source answered not_found or forbidden for the bytes; the
// thing was sent again without its content id, and failed alone
export type ContentOutcome = ContentState | 'sent' | 'none' | 'refused';

const DEFAULT_BATCH = 100;

export class RunContext {
  // What the next run gets as `connection.state`: assign or edit it as the
  // run goes (a copy, so `connection.state` stays what the run began with).
  // Saved only by a finished run; up to 64 KiB of JSON
  state: Json | null;
  // what the source said of itself in this run
  readonly facts: { tokenExpiresAt?: Date; unchanged?: boolean } = {};
  private partialRun = false;
  private finished = false;
  private readonly buffer: RunItem[] = [];
  private sending: Promise<void> = Promise.resolve();
  private readonly frames = new AsyncLocalStorage<Frame>();
  // errors already told to the hub with a Fail
  private readonly reported = new WeakSet<object>();
  private readonly batch: number;
  // the hash of the state the run began with, which Finish expects the hub
  // to still hold
  private readonly expected: string;

  constructor(
    readonly connection: RunConnection,
    private readonly port: RunPort,
    // aborts when the hub wants the run over: stop soon after
    readonly signal: AbortSignal,
    options: RunOptions = {},
  ) {
    this.expected = stableHash(connection.state);
    this.state = structuredClone(connection.state);
    this.batch = options.batch ?? DEFAULT_BATCH;
  }

  get partial() {
    return this.partialRun;
  }

  // The run did not see it all: none of its Complete counts, and no set it
  // builds is kept. Spoils the scopes it is in.
  markPartial() {
    this.partialRun = true;
    this.spoil(this.frames.getStore());
  }

  // Things in the connection's view, sent in batches: a parent before its
  // children. A refusal of a batch (UNKNOWN_PARENT, INVALID_ITEM, QUOTA)
  // rejects the call that sent it, which may be a later one
  async upsert(...items: RunItem[]) {
    this.signal.throwIfAborted();
    this.buffer.push(...items);
    if (this.buffer.length >= this.batch) await this.flush();
  }

  // sends what upsert() holds, in order
  flush(): Promise<void> {
    const items = this.buffer.splice(0);
    if (!items.length) return this.sending;
    const sent = this.sending.then(async () => {
      for (let i = 0; i < items.length; i += this.batch) {
        this.signal.throwIfAborted();
        await this.port.upsert(items.slice(i, i + this.batch));
      }
    });
    this.sending = sent.catch(() => undefined);
    return sent;
  }

  async remove(keys: string[]) {
    await this.ready();
    await this.port.remove(keys);
  }

  // The list under `scope` is whole: the hub closes what this run did not
  // confirm under it. Mostly called by scope()
  async complete(scope: string) {
    await this.ready();
    await this.port.complete(scope);
  }

  // A failure of a scope of the source. Spoils the scopes it is in
  async fail(
    scope: string,
    kind: FailKind,
    options: { retryAfter?: number; message?: string } = {},
  ) {
    this.spoil(this.frames.getStore());
    await this.ready();
    await this.port.fail({ scope, kind, ...options });
  }

  // Lists a scope of the source (a course, a tab, a repository) in `list`,
  // whose things are sent under the item `key`, sent before. Once `list`
  // went through and nothing under it failed or was partial, it says
  // Complete(key). A source's error in it says Fail(key) and ends the scope
  // (undefined); one of auth or a rate limit ends the run too, since the
  // rest would fail alike. Any other error goes on up, the scope left
  // incomplete.
  async scope<T>(key: string, list: () => Promise<T>): Promise<T | undefined> {
    const frame: Frame = {
      key,
      spoiled: false,
      parent: this.frames.getStore(),
    };
    let result: T;
    try {
      result = await this.frames.run(frame, list);
    } catch (error) {
      const verdict = verdictOf(error);
      if (verdict === 'partial') {
        this.partialRun = true;
        this.spoil(frame);
        return undefined;
      }
      this.spoil(frame);
      if (!verdict || this.reported.has(error as object)) throw error;
      await this.ready();
      await this.port.fail({
        scope: key,
        kind: verdict.kind,
        retryAfter: verdict.retryAfter,
        message: verdict.message,
      });
      this.reported.add(error as object);
      if (verdict.kind === 'auth' || verdict.kind === 'rate_limited')
        throw error;
      return undefined;
    }
    if (!frame.spoiled && !this.partialRun) await this.complete(key);
    return result;
  }

  // A thing with content: sent, then its bytes, only if the hub has none
  // for its content id and no other run is sending them. `fetch` is called
  // only then. A thing without a content id is sent alone ('none'). When
  // `fetch` says the bytes are gone or closed (not_found, forbidden), the
  // thing loses its content id and that thing alone is failed ('refused'):
  // the scope it is in keeps its other things and is not completed. Any
  // other error of `fetch` goes up
  async content(
    item: RunItem,
    fetch: () => Promise<BlobData>,
  ): Promise<ContentOutcome> {
    const [outcome] = await this.contents([item], () => fetch());
    return outcome;
  }

  // the same for many things, with one Have
  async contents(
    items: RunItem[],
    fetch: (item: RunItem) => Promise<BlobData>,
  ): Promise<ContentOutcome[]> {
    await this.upsert(...items);
    const ids = [
      ...new Set(items.flatMap((i) => (i.contentId ? [i.contentId] : []))),
    ];
    if (!ids.length) return items.map(() => 'none');
    await this.ready();
    const states = await this.port.have(ids);
    const sent = new Map<string, ContentOutcome>();
    for (const item of items) {
      const id = item.contentId;
      if (!id || sent.has(id)) continue;
      const state = states.get(id) ?? 'missing';
      if (state !== 'missing') {
        sent.set(id, state);
        continue;
      }
      this.signal.throwIfAborted();
      let data: BlobData;
      try {
        data = await fetch(item);
      } catch (error) {
        const verdict = verdictOf(error);
        if (
          !verdict ||
          verdict === 'partial' ||
          (verdict.kind !== 'not_found' && verdict.kind !== 'forbidden')
        )
          throw error;
        await this.refuse(
          items.filter((i) => i.contentId === id),
          verdict,
        );
        sent.set(id, 'refused');
        continue;
      }
      await this.port.putBlob(id, data);
      sent.set(id, 'sent');
    }
    return items.map((i) => (i.contentId ? sent.get(i.contentId)! : 'none'));
  }

  // A set of things under `scope`, named by `setId`, which must say the
  // whole list (a commit, and whatever setting changes the list). A set the
  // hub knows is used as it is ('known'); one it doesn't is listed by
  // `build` (upserts under `scope`) and kept once the run finishes whole
  // ('built'). Either way it replaces the set the scope had.
  async set(
    scope: string,
    setId: string,
    build: () => Promise<void>,
  ): Promise<'known' | 'built'> {
    await this.ready();
    if (await this.port.haveSet(setId)) {
      await this.port.useSet(scope, setId);
      return 'known';
    }
    await build();
    await this.ready();
    await this.port.useSet(scope, setId);
    return 'built';
  }

  // Ends the run: saves `state` and applies its Complete and sets unless it
  // is partial. runConnector() calls it.
  async finish(options: { partial?: boolean } = {}) {
    if (this.finished) return;
    await this.ready();
    this.finished = true;
    await this.port.finish({
      state: this.state,
      expected: this.expected,
      partial: this.partialRun || !!options.partial,
      facts: this.facts,
    });
  }

  // a source error the run already told the hub of
  wasReported(error: unknown) {
    return typeof error === 'object' && !!error && this.reported.has(error);
  }

  markReported(error: unknown) {
    if (typeof error === 'object' && error) this.reported.add(error);
  }

  // things whose bytes the source refused to this connection: sent again
  // without the content id, so no link carries it, and failed one by one
  private async refuse(
    items: RunItem[],
    verdict: { kind: FailKind; message: string },
  ) {
    await this.upsert(...items.map(({ contentId: _refused, ...rest }) => rest));
    for (const item of items)
      await this.fail(item.key, verdict.kind, { message: verdict.message });
  }

  private async ready() {
    this.signal.throwIfAborted();
    await this.flush();
  }

  private spoil(frame: Frame | undefined) {
    for (let at = frame; at; at = at.parent) at.spoiled = true;
  }
}

// Runs a connector's sync and finishes the run. A source's error that
// escapes it says the run did not see it all: it finishes partial, with a
// Fail of the whole connection for auth, a rate limit or the source down.
// An escaped not_found or forbidden is not taken as the connection gone (a
// stray 404 of a side endpoint would close every link): it is told as down,
// and access stays. A connector that means the whole connection is gone
// says so with run.fail('', ...). Any other error rejects once the run
// finished partial. A run whose signal aborted is not finished: the hub
// let go of it.
export async function runConnector(connector: ConnectsSource, run: RunContext) {
  try {
    await connector.sync(run);
  } catch (error) {
    if (run.signal.aborted) throw error;
    const verdict = verdictOf(error);
    if (verdict && verdict !== 'partial' && !run.wasReported(error)) {
      const kind =
        verdict.kind === 'not_found' || verdict.kind === 'forbidden'
          ? 'down'
          : verdict.kind;
      await run.fail('', kind, {
        retryAfter: verdict.retryAfter,
        message: verdict.message,
      });
      run.markReported(error);
    }
    await run.finish({ partial: true });
    if (!verdict) throw error;
    return;
  }
  await run.finish();
}
