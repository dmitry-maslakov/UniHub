import type { ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import { CommandHandler, CqrsModule, QueryHandler } from '@nestjs/cqrs';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createClient } from '@connectrpc/connect';
import { createGrpcTransport } from '@connectrpc/connect-node';
import {
  Hub,
  hubReasonOf,
  ItemSchema,
  ManifestSchema,
  stableHash,
} from '@app/connector-kit';
import {
  AnnounceManifestCommand,
  ConnectorOfKeyQuery,
} from '../src/connections/contracts.js';
import { ErrorsModule } from '../src/platform/errors/errors.module.js';
import { roleConfig } from '../src/platform/role/role.config.js';
import type { RunConnection } from '../src/runs/application/run-types.js';
import { CallerAuth } from '../src/runs/infrastructure/transport/auth.interceptor.js';
import { ConnectRouter } from '../src/runs/infrastructure/transport/connect-router.js';
import { HubService } from '../src/runs/infrastructure/transport/hub.service.js';
import { KeyThrottle } from '../src/runs/infrastructure/transport/key-throttle.js';
import { transportConfig } from '../src/runs/infrastructure/transport/transport.config.js';
import { hashOfToken } from '../src/runs/domain/run-token.js';
import { runner, runsRig } from './runs-rig.js';
import { sha256 } from './sha256.js';

// The Hub service over a real socket, on runs' use cases and the run
// writer on Postgres (runs-rig.ts); the connectors' keys and what they
// announce are handlers of the spec's.

const KEY = 'ck_the-key-of-wiki';
const OTHER_KEY = 'ck_the-key-of-other';

@QueryHandler(ConnectorOfKeyQuery)
class KeyHandler implements IQueryHandler<ConnectorOfKeyQuery> {
  async execute({ key }: ConnectorOfKeyQuery) {
    return key === KEY ? 'wiki' : key === OTHER_KEY ? 'other' : null;
  }
}

const announced: AnnounceManifestCommand[] = [];

@CommandHandler(AnnounceManifestCommand)
class AnnounceHandler implements ICommandHandler<AnnounceManifestCommand> {
  async execute(command: AnnounceManifestCommand) {
    announced.push(command);
  }
}

async function bootHub({ callsPerMinute = 600 } = {}) {
  announced.length = 0;
  const rig = await runsRig({
    runners: [runner('wiki'), runner('other')],
    realWriter: true,
    imports: [CqrsModule.forRoot(), ErrorsModule],
    providers: [
      {
        provide: transportConfig.KEY,
        useValue: {
          grpc: { host: '127.0.0.1', port: 0 },
          maxMessageBytes: 1024 * 1024,
          callsPerMinute,
          callTimeoutMs: 5000,
        },
      },
      {
        provide: roleConfig.KEY,
        useValue: { api: true, worker: false, models: false },
      },
      ThrottlerStorageService,
      KeyThrottle,
      CallerAuth,
      HubService,
      ConnectRouter,
      KeyHandler,
      AnnounceHandler,
    ],
  });
  // the connections of the spec, by name
  const ids: Record<string, string> = {};
  const connect = (name: string, more: Partial<RunConnection> = {}) =>
    rig
      .connect('wiki', {
        kind: 'token',
        settings: { site: 'wiki.example' },
        secrets: { token: 'secret' },
        state: { at: 1 },
        ...more,
      })
      .then((id) => (ids[name] = id));
  return {
    ...rig,
    ids,
    connect,
    // a run of a connection of 'wiki' going, opened as a connector opens
    // one: its token
    async run(name: string, more: Partial<RunConnection> = {}) {
      return (await rig.runs.open('wiki', await connect(name, more))).token;
    },
    // its lease ran out
    async lose(token: string) {
      const run = await rig.db.run.findFirstOrThrow({
        where: { tokenHash: hashOfToken(token) },
      });
      await rig.leases.release(run.id);
    },
    // the keys of a connection's links
    async keys(name: string) {
      return (
        await rig.db.link.findMany({
          where: { connectionId: ids[name] },
          select: { item: { select: { key: true } } },
        })
      )
        .map((l) => l.item.key)
        .sort();
    },
    async state(name: string) {
      return (
        await rig.db.connection.findUniqueOrThrow({ where: { id: ids[name] } })
      ).state;
    },
    grpcUrl: `http://127.0.0.1:${rig.app.get(ConnectRouter).port}`,
  };
}

const item = (init: Parameters<typeof create<typeof ItemSchema>>[1]) =>
  create(ItemSchema, init);

type Hub = Awaited<ReturnType<typeof bootHub>>;
let hub: Hub;
// the tokens of the runs a spec opened, by name
const tokens: Record<string, string> = {};

afterEach(() => hub?.app.close());

// a client of the hub as a connector, calling with a key or a run's token
const client = (token: string) => ({
  rpc: createClient(
    Hub,
    createGrpcTransport({
      baseUrl: hub.grpcUrl,
      interceptors: [
        (next) => (request) => {
          request.header.set('authorization', `Bearer ${token}`);
          return next(request);
        },
      ],
    }),
  ),
});

// a content's bytes as PutBlob takes them: its id, the data, their sha256
async function* blob(contentId: string, data: string, sha = sha256(data)) {
  yield { part: { case: 'contentId' as const, value: contentId } };
  yield { part: { case: 'data' as const, value: Buffer.from(data) } };
  yield { part: { case: 'sha256' as const, value: sha } };
}

// What a connector's run does: a course with files, their bytes where the hub
// lacks them, a list said whole, a scope that failed, and its end
async function drive({ rpc }: ReturnType<typeof client>) {
  await rpc.upsert({
    items: [
      item({ key: 'c1', type: 'course', title: 'Course 1' }),
      item({
        key: 'c1/f1',
        parent: 'c1',
        type: 'file',
        title: 'f1.pdf',
        contentId: 'f1@v1',
        size: 3n,
        metaJson: '{"due":"2026-01-01"}',
        updatedAt: timestampFromDate(new Date('2026-01-02T10:00:00Z')),
      }),
      item({ key: 'c1/f2', parent: 'c1', type: 'file', contentId: 'f2@v1' }),
    ],
  });
  const have = await rpc.have({ contentIds: ['f1@v1', 'f2@v1'] });
  expect(have.answers.map((a) => a.state)).toEqual([2, 2]);
  const { sha256: sha } = await rpc.putBlob(blob('f1@v1', 'pdf'));
  await rpc.complete({ scope: 'c1' });
  await rpc.fail({ scope: 'c9', code: 4, retryAfterSeconds: 60 });
  await rpc.finish({ stateJson: '{"at":2}', sourceFacts: {} });
  return sha;
}

describe('the Hub service', () => {
  it('serves a whole run', async () => {
    hub = await bootHub();
    const token = await hub.run('A');
    expect(await drive(client(token))).toBe(sha256('pdf'));
    expect(await hub.keys('A')).toEqual(['c1', 'c1/f1', 'c1/f2']);
    expect(await hub.state('A')).toEqual({ at: 2 });
    expect(hub.blobs.stored.size).toBe(1);
    expect(
      await hub.db.run.findFirstOrThrow({
        where: { connectionId: hub.ids.A },
      }),
    ).toMatchObject({ failScope: 'c9', status: 'succeeded' });
  });

  it("writes only to the token's connection", async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    tokens.rt_b = await hub.run('B');
    const a = client(tokens.rt_a);
    await a.rpc.upsert({ items: [item({ key: 'c1', type: 'course' })] });
    expect(await hub.keys('A')).toEqual(['c1']);
    expect(await hub.keys('B')).toEqual([]);
    // the connection the call names is none of its say: there is none to name
    await client(tokens.rt_b).rpc.upsert({
      items: [item({ key: 'c2', type: 'course' })],
    });
    expect(await hub.keys('A')).toEqual(['c1']);
    expect(await hub.keys('B')).toEqual(['c2']);
  });

  it('refuses a PutBlob whose sha256 is wrong, as DATA_LOSS, and keeps nothing', async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    const { rpc } = client(tokens.rt_a);
    await rpc.upsert({
      items: [item({ key: 'f', type: 'file', contentId: 'f@1' })],
    });
    await rpc.have({ contentIds: ['f@1'] });
    const wrong = await rpc
      .putBlob(blob('f@1', 'pdf', sha256('other')))
      .catch((e) => e);
    expect(wrong).toBeInstanceOf(ConnectError);
    expect((wrong as ConnectError).code).toBe(Code.DataLoss);
    expect(
      await hub.db.contentRef.findFirst({
        where: { space: 'wiki', contentId: 'f@1' },
      }),
    ).toMatchObject({ hash: null });
    // none at the end is as wrong
    async function* bare() {
      yield { part: { case: 'contentId' as const, value: 'f@1' } };
      yield { part: { case: 'data' as const, value: Buffer.from('pdf') } };
    }
    await expect(rpc.putBlob(bare())).rejects.toMatchObject({
      code: Code.DataLoss,
    });
    const right = await rpc.putBlob(blob('f@1', 'pdf'));
    expect(right.sha256).toBe(sha256('pdf'));
  });

  it("answers the contract's reasons with their ErrorInfo", async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    tokens.rt_p = await hub.run('P', { trusted: false });
    const { rpc } = client(tokens.rt_a);
    const orphan = await rpc
      .upsert({ items: [item({ key: 'x', parent: 'nope', type: 'file' })] })
      .catch((e) => e);
    expect(hubReasonOf(orphan)).toBe('UNKNOWN_PARENT');
    expect(orphan.code).toBe(Code.InvalidArgument);
    const invalid = await rpc
      .upsert({ items: [item({ key: 'y', type: 'file', metaJson: '{' })] })
      .catch((e) => e);
    expect(hubReasonOf(invalid)).toBe('INVALID_ITEM');
    const big = await rpc
      .finish({ stateJson: JSON.stringify({ s: 'x'.repeat(70_000) }) })
      .catch((e) => e);
    expect(hubReasonOf(big)).toBe('STATE_TOO_LARGE');
    // a personal run past its quota of 5 items
    const quota = await client(tokens.rt_p)
      .rpc.upsert({
        items: Array.from({ length: 6 }, (_, i) =>
          item({ key: `k${i}`, type: 'file' }),
        ),
      })
      .catch((e) => e);
    expect(hubReasonOf(quota)).toBe('QUOTA');
    expect(quota.code).toBe(Code.ResourceExhausted);
  });

  it('tells a lost run, whatever it calls next, and an unknown token apart', async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    await hub.lose(tokens.rt_a);
    const lost = await client(tokens.rt_a)
      .rpc.upsert({ items: [item({ key: 'c', type: 'course' })] })
      .catch((e) => e);
    expect(hubReasonOf(lost)).toBe('RUN_LOST');
    const unknown = await client('rt_nobody')
      .rpc.complete({ scope: '' })
      .catch((e) => e);
    expect(unknown.code).toBe(Code.Unauthenticated);
    expect(hubReasonOf(unknown)).toBeUndefined();
  });

  it('refuses a Finish of a run whose state moved on', async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    const { rpc } = client(tokens.rt_a);
    await expect(
      rpc.finish({ stateJson: '{}', expected: stableHash({ at: 0 }) }),
    ).rejects.toSatisfy((e) => hubReasonOf(e) === 'RUN_LOST');
    expect(await hub.state('A')).toEqual({ at: 1 });
    // the state the run began with
    await rpc.finish({ stateJson: '{"a":1}', expected: stableHash({ at: 1 }) });
    expect(await hub.state('A')).toEqual({ a: 1 });
    // and the run is over: its token writes no more
    await expect(rpc.complete({ scope: '' })).rejects.toSatisfy(
      (e) => hubReasonOf(e) === 'RUN_LOST',
    );
  });

  describe('the calls with a connector key', () => {
    it("lists the connector's connections and opens a run of one", async () => {
      hub = await bootHub();
      const c1 = await hub.connect('c1', { settings: { site: 'a' } });
      // one that reads nothing now isn't listed
      await hub.connect('c2', { status: 'disabled' });
      const { rpc } = client(KEY);
      expect((await rpc.connections({})).connections).toEqual([
        expect.objectContaining({ id: c1, settingsJson: '{"site":"a"}' }),
      ]);
      const opened = await rpc.openRun({ connectionId: c1 });
      expect(opened.token).toMatch(/^rt_/);
      expect(await hub.row(opened.runId)).toMatchObject({
        connectionId: c1,
        status: 'running',
      });
      // not another connector's
      await expect(
        client(OTHER_KEY).rpc.openRun({ connectionId: c1 }),
      ).rejects.toMatchObject({ code: Code.NotFound });
    });

    it('takes what a connector announces, as its own', async () => {
      hub = await bootHub();
      const manifest = create(ManifestSchema, { connector: 'wiki' });
      await client(KEY).rpc.announce(manifest);
      expect(announced).toHaveLength(1);
      expect(announced[0].connectorId).toBe('wiki');
      expect(announced[0].manifest.connector).toBe('wiki');
      await client(OTHER_KEY).rpc.announce(manifest);
      expect(announced[1].connectorId).toBe('other');
    });
  });

  describe('who may call what', () => {
    it("takes a key for the connector's calls and a token for the run's, not the other way", async () => {
      hub = await bootHub();
      tokens.rt_a = await hub.run('A');
      const byKey = client(KEY).rpc;
      const byToken = client(tokens.rt_a).rpc;
      await expect(byKey.complete({ scope: '' })).rejects.toMatchObject({
        code: Code.Unauthenticated,
      });
      for (const rpc of [byToken, client('ck_revoked').rpc, client('').rpc])
        await expect(rpc.connections({})).rejects.toMatchObject({
          code: Code.Unauthenticated,
        });
    });

    it('counts the calls of a key and of a run a minute, each its own', async () => {
      hub = await bootHub({ callsPerMinute: 3 });
      tokens.rt_a = await hub.run('A');
      tokens.rt_b = await hub.run('B');
      const key = client(KEY).rpc;
      for (let i = 0; i < 3; i++) await key.connections({});
      await expect(key.connections({})).rejects.toMatchObject({
        code: Code.ResourceExhausted,
      });
      // another connector's key, and a run, have their own
      await client(OTHER_KEY).rpc.connections({});
      const a = client(tokens.rt_a).rpc;
      for (let i = 0; i < 3; i++) await a.complete({ scope: '' });
      await expect(a.complete({ scope: '' })).rejects.toMatchObject({
        code: Code.ResourceExhausted,
      });
      await client(tokens.rt_b).rpc.complete({ scope: '' });
    });
  });
});

describe('the h2c server', () => {
  it('answers on its address and stops with the app, cutting what is in flight', async () => {
    hub = await bootHub();
    const { rpc } = client(KEY);
    await rpc.connections({});
    await hub.app.close();
    await expect(rpc.connections({})).rejects.toBeDefined();
  });

  it('is not started with no address, or where the API does not run', async () => {
    const none = new ConnectRouter(
      {} as never,
      {} as never,
      { grpc: null } as never,
      { api: true } as never,
    );
    await none.onApplicationBootstrap();
    expect(none.port).toBeUndefined();
    const worker = new ConnectRouter(
      {} as never,
      {} as never,
      { grpc: { host: '127.0.0.1', port: 0 } } as never,
      { api: false } as never,
    );
    await worker.onApplicationBootstrap();
    expect(worker.port).toBeUndefined();
    await none.onApplicationShutdown();
  });
});
