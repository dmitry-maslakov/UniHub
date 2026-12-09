import { Readable } from 'node:stream';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import {
  Code,
  type HandlerContext,
  type ServiceImpl,
} from '@connectrpc/connect';
import {
  ContentState,
  failKindOf,
  Hub,
  type Item,
  type PutBlobRequest,
} from '@app/connector-kit';
import type { Json } from '@app/kernel';
import { Injectable } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  InvalidItemError,
  RunWriter,
  type ContentAnswer,
  type ItemInput,
} from '../../../catalog/contracts.js';
import { AnnounceManifestCommand } from '../../../connections/contracts.js';
import { RunSessions } from '../../application/run-sessions.js';
import { Runs } from '../../application/runs.js';
import { connectorOf, runOf, sessionOf } from './auth.interceptor.js';
import { refusal } from './errors.js';

const STATES: Record<ContentAnswer, ContentState> = {
  have: ContentState.HAVE,
  missing: ContentState.MISSING,
  downloading: ContentState.DOWNLOADING,
};

const jsonOf = (text: string | undefined, what: string, key: string) => {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as Json;
  } catch {
    throw new InvalidItemError([`${key}: ${what} is not JSON`]);
  }
};

// an Item as the writer takes it: dates and JSON read
export const itemOf = (item: Item): ItemInput => ({
  key: item.key,
  parent: item.parent,
  type: item.type,
  title: item.title,
  url: item.url,
  mime: item.mime,
  size: item.size === undefined ? undefined : Number(item.size),
  publishedAt: item.publishedAt && timestampDate(item.publishedAt),
  updatedAt: item.updatedAt && timestampDate(item.updatedAt),
  meta: jsonOf(item.metaJson, 'meta', item.key),
  attrs: jsonOf(item.attrsJson, 'attrs', item.key),
  text: item.text,
  contentId: item.contentId,
});

// the state a run saves: JSON, none being null
function stateOf(text: string): Json {
  try {
    return text ? (JSON.parse(text) as Json) : null;
  } catch {
    throw refusal(Code.InvalidArgument, 'the state is not JSON');
  }
}

// the bytes of a PutBlob's parts after the first, the sha256 kept for the
// writer to check when they are in
async function* dataOf(
  parts: AsyncIterator<PutBlobRequest>,
  sha: { value?: string },
) {
  for (let next = await parts.next(); !next.done; next = await parts.next()) {
    const { part } = next.value;
    if (part.case === 'data')
      yield Buffer.from(
        part.value.buffer,
        part.value.byteOffset,
        part.value.byteLength,
      );
    else if (part.case === 'sha256') sha.value = part.value;
    else
      throw refusal(
        Code.InvalidArgument,
        'only data and, last, the sha256 follow the content id',
      );
  }
}

// What the hub answers a connector (hub.proto, connectors-v3.md, §8),
// whichever way it comes (gRPC, Connect over h2 or over HTTP): the run's
// writes go to RunWriter as its token's connection (the run's session,
// whose lease each call renews), its Finish ends it (RunSessions), and the
// calls that ask for work go to the run queue as their connector's (Runs).
@Injectable()
export class HubService {
  constructor(
    private readonly writer: RunWriter,
    private readonly runs: Runs,
    private readonly sessions: RunSessions,
    private readonly commands: CommandBus,
  ) {}

  readonly implementation: ServiceImpl<typeof Hub> = {
    announce: async (manifest, context) => {
      await this.commands.execute(
        new AnnounceManifestCommand(connectorOf(context), manifest),
      );
      return {};
    },

    nextRun: async ({ waitSeconds }, context) => {
      // no longer than RUN_LONG_POLL_SECONDS, which Runs holds it to
      const grant = await this.runs.next(
        connectorOf(context),
        Math.max(waitSeconds, 0) * 1000,
        context.signal,
      );
      return { grant: grant ?? undefined };
    },

    connections: async (_, context) => ({
      connections: (await this.runs.connectionsOf(connectorOf(context))).map(
        (c) => ({
          id: c.id,
          kind: c.kind,
          settingsJson: JSON.stringify(c.settings),
        }),
      ),
    }),

    openRun: ({ connectionId }, context) =>
      this.runs.open(connectorOf(context), connectionId),

    upsert: async ({ items }, context) => {
      await this.writer.upsert(runOf(context), items.map(itemOf));
      return { accepted: items.length };
    },

    remove: async ({ keys }, context) => {
      await this.writer.remove(runOf(context), keys);
      return {};
    },

    complete: async ({ scope }, context) => {
      await this.writer.complete(runOf(context), scope);
      return {};
    },

    have: async ({ contentIds }, context) => ({
      answers: (await this.writer.have(runOf(context), contentIds)).map(
        ({ contentId, state }) => ({ contentId, state: STATES[state] }),
      ),
    }),

    putBlob: (parts, context) => this.putBlob(parts, context),

    haveSet: async ({ setId }, context) => ({
      known: (await this.writer.haveSet(runOf(context), setId)) === 'known',
    }),

    useSet: async ({ scope, setId }, context) => {
      await this.writer.useSet(runOf(context), scope, setId);
      return {};
    },

    fail: async (request, context) => {
      const code = failKindOf(request.code);
      if (!code) throw refusal(Code.InvalidArgument, 'a fail names its code');
      await this.writer.fail(runOf(context), {
        scope: request.scope,
        code,
        retryAfter:
          request.retryAfterSeconds === undefined
            ? undefined
            : new Date(Date.now() + request.retryAfterSeconds * 1000),
        message: request.message,
      });
      return {};
    },

    finish: async (request, context) => {
      await this.sessions.finish(sessionOf(context), {
        state: stateOf(request.stateJson),
        partial: request.partial,
        expectedState: request.expected,
        tokenExpiresAt:
          request.sourceFacts?.tokenExpiresAt &&
          timestampDate(request.sourceFacts.tokenExpiresAt),
        unchanged: request.sourceFacts?.unchanged,
      });
      return {};
    },
  };

  // The content id, then the data, then the sha256 of all of it; the bytes
  // go to the writer as they come, and what they hash to is checked against
  // the last part once they are in
  private async putBlob(
    requests: AsyncIterable<PutBlobRequest>,
    context: HandlerContext,
  ) {
    const run = runOf(context);
    const parts = requests[Symbol.asyncIterator]();
    const first = await parts.next();
    if (first.done || first.value.part.case !== 'contentId')
      throw refusal(Code.InvalidArgument, 'the first part is the content id');
    const sha: { value?: string } = {};
    // no sha256 at the end is a mismatch, bytes unchecked are not kept
    const { hash } = await this.writer.putBlob(
      run,
      first.value.part.value,
      Readable.from(dataOf(parts, sha), { objectMode: false }),
      () => sha.value ?? '',
    );
    return { sha256: hash };
  }
}
