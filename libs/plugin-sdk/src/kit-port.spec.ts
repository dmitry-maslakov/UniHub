import { create } from '@bufbuild/protobuf';
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  Code,
  ConnectError,
  createRouterTransport,
  type HandlerContext,
} from '@connectrpc/connect';
import {
  ContentState,
  createHubClient,
  ERROR_DOMAIN,
  failKindOf,
  Hub,
  RunGrantSchema,
  type Item,
} from '@app/connector-kit';
import { ErrorInfoSchema } from '@app/connector-kit/gen/google/rpc/error_details_pb.js';
import type { RunItem } from './connector.js';
import { HubRefusedError } from './errors.js';
import { itemOf, runOfGrant } from './kit-port.js';
import { runConnector } from './run.js';
import { FakeHub } from './testing/fake-hub.js';

// A connector outside the hub, over connector-kit's client, against the
// fake hub served as the Hub service: the run reads and writes the same.

const fromItem = (item: Item): RunItem => ({
  key: item.key,
  type: item.type,
  ...(item.parent && { parent: item.parent }),
  ...(item.title && { title: item.title }),
  ...(item.contentId && { contentId: item.contentId }),
  ...(item.size !== undefined && { size: Number(item.size) }),
  ...(item.publishedAt && { publishedAt: timestampDate(item.publishedAt) }),
  ...(item.metaJson && { meta: JSON.parse(item.metaJson) }),
});

const STATE = {
  have: ContentState.HAVE,
  missing: ContentState.MISSING,
  downloading: ContentState.DOWNLOADING,
};

// the token travels in a header over a real transport; a transport given to
// the client goes without the client's interceptor, so it is closed over here
function served(hub: FakeHub, token: string) {
  const port = (_context: HandlerContext) => hub.port(token);
  // the hub's refusals as the transports send them
  const refusing =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await call(...args);
      } catch (error) {
        if (!(error instanceof HubRefusedError)) throw error;
        throw new ConnectError(
          error.message,
          Code.FailedPrecondition,
          undefined,
          [
            {
              desc: ErrorInfoSchema,
              value: create(ErrorInfoSchema, {
                domain: ERROR_DOMAIN,
                reason: error.reason,
              }),
            },
          ],
        );
      }
    };
  return createRouterTransport(({ service }) =>
    service(Hub, {
      upsert: refusing(async (req, ctx) => {
        await port(ctx).upsert(req.items.map(fromItem));
        return { accepted: req.items.length };
      }),
      remove: refusing(async (req, ctx) => {
        await port(ctx).remove(req.keys);
        return {};
      }),
      complete: refusing(async (req, ctx) => {
        await port(ctx).complete(req.scope);
        return {};
      }),
      have: refusing(async (req, ctx) => {
        const states = await port(ctx).have(req.contentIds);
        return {
          answers: [...states].map(([contentId, state]) => ({
            contentId,
            state: STATE[state],
          })),
        };
      }),
      putBlob: refusing(async (parts, ctx) => {
        let id = '';
        const chunks: Uint8Array[] = [];
        for await (const { part } of parts) {
          if (part.case === 'contentId') id = part.value;
          if (part.case === 'data') chunks.push(part.value);
        }
        return { sha256: await port(ctx).putBlob(id, Buffer.concat(chunks)) };
      }),
      haveSet: refusing(async (req, ctx) => ({
        known: await port(ctx).haveSet(req.setId),
      })),
      useSet: refusing(async (req, ctx) => {
        await port(ctx).useSet(req.scope, req.setId);
        return {};
      }),
      fail: refusing(async (req, ctx) => {
        await port(ctx).fail({
          scope: req.scope,
          kind: failKindOf(req.code)!,
          retryAfter: req.retryAfterSeconds,
          message: req.message,
        });
        return {};
      }),
      finish: refusing(async (req, ctx) => {
        await port(ctx).finish({
          state: JSON.parse(req.stateJson),
          expected: req.expected,
          partial: req.partial,
          facts: {
            tokenExpiresAt:
              req.sourceFacts?.tokenExpiresAt &&
              timestampDate(req.sourceFacts.tokenExpiresAt),
          },
        });
        return {};
      }),
    }),
  );
}

describe('a run over connector-kit', () => {
  it('writes what a built-in run writes', async () => {
    const hub = new FakeHub().connector('notes').user('u');
    const id = hub.connect({
      connector: 'notes',
      owner: { user: 'u' },
      settings: { site: 'notes.example' },
      secrets: { token: 'tok' },
      state: { cursor: 1 },
    });
    const local = hub.openRun(id);
    const grant = create(RunGrantSchema, {
      runId: local.runId,
      token: local.token,
      connection: {
        id,
        kind: 'default',
        settingsJson: JSON.stringify(local.connection.settings),
        secretsJson: JSON.stringify(local.connection.secrets),
        stateJson: JSON.stringify(local.connection.state),
      },
      deadline: timestampFromDate(new Date(Date.now() + 60_000)),
    });
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'grpc',
      token: grant.token,
      transport: served(hub, local.token),
    });
    const run = runOfGrant(grant, client, new AbortController().signal);
    expect(run.connection).toMatchObject({
      settings: { site: 'notes.example' },
      secrets: { token: 'tok' },
      state: { cursor: 1 },
    });

    await runConnector(
      {
        configure: vi.fn(),
        async sync(r) {
          await r.scope('', async () => {
            await r.upsert({ key: 'n/c', type: 'course', title: 'Algebra' });
            await r.content(
              {
                key: 'n/f',
                parent: 'n/c',
                type: 'file',
                contentId: 'n/f@1',
                size: 5,
              },
              async () => Buffer.from('bytes'),
            );
          });
          r.state = { cursor: 2 };
          r.facts.tokenExpiresAt = new Date(Date.now() + 3_600_000);
        },
      },
      run,
    );

    expect(hub.view('u')).toMatchObject([
      { key: 'n/c', title: 'Algebra' },
      {
        key: 'n/f',
        parent: 'n/c',
        contentId: 'n/f@1',
        hash: expect.any(String),
      },
    ]);
    expect(hub.connection(id)).toMatchObject({
      state: { cursor: 2 },
      expiresAt: expect.any(Date),
    });
    expect(hub.run(local.runId).status).toBe('succeeded');
    await expect(run.complete('')).rejects.toMatchObject({
      name: 'HubRefusedError',
      reason: 'RUN_LOST',
    });
  });

  it('sends every field of a thing', () => {
    const at = new Date('2026-03-01T10:00:00Z');
    const item = itemOf({
      key: 'k',
      type: 'event',
      size: 3,
      publishedAt: at,
      meta: { section: 'A' },
      attrs: { starts: '10:00' },
      text: 'hello',
    });
    expect(item).toMatchObject({
      key: 'k',
      type: 'event',
      size: 3n,
      metaJson: '{"section":"A"}',
      attrsJson: '{"starts":"10:00"}',
      text: 'hello',
    });
    expect(timestampDate(item.publishedAt!)).toEqual(at);
    expect(item.parent).toBeUndefined();
    expect(item.contentId).toBeUndefined();
  });
});
