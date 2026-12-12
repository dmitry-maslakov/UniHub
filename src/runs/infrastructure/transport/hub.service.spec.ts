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
import { sha256 } from '../../../../test/sha256.js';
import { ConnectRouter } from './connect-router.js';
import {
  announced,
  bootHub,
  KEY,
  OTHER_KEY,
  wikiConnection,
} from './transport.fixtures.js';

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
    const links = [...hub.store.linksOf('A')].map(([key, link]) => ({
      key,
      parent: link.parentId && hub.store.keyOf(link.parentId),
      hasContent: link.contentRefId !== null,
    }));
    expect(links).toEqual([
      { key: 'c1', parent: null, hasContent: false },
      { key: 'c1/f1', parent: 'c1', hasContent: true },
      { key: 'c1/f2', parent: 'c1', hasContent: true },
    ]);
    expect(hub.connections.states.get('A')?.state).toEqual({ at: 2 });
    expect(hub.blobs.stored.size).toBe(1);
    expect(hub.log.failures).toHaveLength(1);
  });

  it("writes only to the token's connection", async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    tokens.rt_b = await hub.run('B');
    const a = client(tokens.rt_a);
    await a.rpc.upsert({ items: [item({ key: 'c1', type: 'course' })] });
    expect([...hub.store.linksOf('A').keys()]).toEqual(['c1']);
    expect(hub.store.linksOf('B').size).toBe(0);
    // the connection the call names is none of its say: there is none to name
    await client(tokens.rt_b).rpc.upsert({
      items: [item({ key: 'c2', type: 'course' })],
    });
    expect([...hub.store.linksOf('A').keys()]).toEqual(['c1']);
    expect([...hub.store.linksOf('B').keys()]).toEqual(['c2']);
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
    expect(hub.store.refs[0].hash).toBeNull();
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
    expect(hub.connections.states.get('A')).toBeUndefined();
    // the state the run began with
    await rpc.finish({ stateJson: '{"a":1}', expected: stableHash({ at: 1 }) });
    expect(hub.connections.states.get('A')?.state).toEqual({ a: 1 });
    // and the run is over: its token writes no more
    await expect(rpc.complete({ scope: '' })).rejects.toSatisfy(
      (e) => hubReasonOf(e) === 'RUN_LOST',
    );
  });

  describe('the calls with a connector key', () => {
    it("lists the connector's connections and opens a run of one", async () => {
      hub = await bootHub();
      hub.ports.connections.set(
        'c1',
        wikiConnection('c1', { settings: { site: 'a' } }),
      );
      // one that reads nothing now isn't listed
      hub.ports.connections.set(
        'c2',
        wikiConnection('c2', { status: 'disabled' }),
      );
      const { rpc } = client(KEY);
      expect((await rpc.connections({})).connections).toEqual([
        expect.objectContaining({ id: 'c1', settingsJson: '{"site":"a"}' }),
      ]);
      const opened = await rpc.openRun({ connectionId: 'c1' });
      expect(opened.token).toMatch(/^rt_/);
      expect(hub.repo.rows.get(opened.runId)).toMatchObject({
        connectionId: 'c1',
        status: 'running',
      });
      // not another connector's
      await expect(
        client(OTHER_KEY).rpc.openRun({ connectionId: 'c1' }),
      ).rejects.toMatchObject({ code: Code.NotFound });
    });

    it('takes what a pull connector announces, as its own', async () => {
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
