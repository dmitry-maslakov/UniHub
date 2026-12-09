import { create } from '@bufbuild/protobuf';
import { stableHash } from '@app/connector-kit';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError } from '@connectrpc/connect';
import {
  createHubClient,
  hubReasonOf,
  ItemSchema,
  ManifestSchema,
  type HubClient,
  type HubProtocol,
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

// a client of the hub as a connector, by the way it reaches it
const client = (protocol: HubProtocol, token: string) =>
  createHubClient({
    protocol,
    token,
    baseUrl: protocol === 'connect-http1' ? hub.httpUrl : hub.grpcUrl,
  });

const PROTOCOLS: HubProtocol[] = ['grpc', 'connect', 'connect-http1'];

// What a connector's run does: a course with files, their bytes where the hub
// lacks them, a list said whole, a scope that failed, and its end
async function drive(hubClient: HubClient) {
  const { rpc } = hubClient;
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
  const sha = await hubClient.putBlob('f1@v1', Buffer.from('pdf'));
  await rpc.complete({ scope: 'c1' });
  await rpc.fail({ scope: 'c9', code: 4, retryAfterSeconds: 60 });
  await rpc.finish({ stateJson: '{"at":2}', sourceFacts: {} });
  return sha;
}

describe('the Hub service', () => {
  it('serves a whole run alike over gRPC, Connect on h2 and Connect over HTTP', async () => {
    hub = await bootHub();
    const outcomes = [];
    for (const [i, protocol] of PROTOCOLS.entries()) {
      const connection = `conn-${i}`;
      // a space of its own, so every run's Have hears the same
      const token = await hub.run(connection, { space: `wiki-${i}` });
      const sha = await drive(client(protocol, token));
      const links = [...hub.store.linksOf(connection)].map(([key, link]) => ({
        key,
        type: link.type,
        title: link.title,
        size: link.size,
        meta: link.meta,
        updatedAt: link.sourceUpdatedAt?.toISOString() ?? null,
        parent: link.parentId && hub.store.keyOf(link.parentId),
        hasContent: link.contentRefId !== null,
      }));
      outcomes.push({
        sha,
        links,
        state: hub.connections.states.get(connection)?.state,
      });
    }
    expect(outcomes[0].sha).toBe(sha256('pdf'));
    expect(outcomes[0].links.map((l) => l.key)).toEqual([
      'c1',
      'c1/f1',
      'c1/f2',
    ]);
    expect(outcomes[0].state).toEqual({ at: 2 });
    // the one run, three ways: nothing of the way is in what it wrote
    expect(outcomes[1]).toEqual(outcomes[0]);
    expect(outcomes[2]).toEqual(outcomes[0]);
    expect(hub.blobs.stored.size).toBe(1);
    expect(hub.log.failures).toHaveLength(3);
  });

  it("writes only to the token's connection", async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    tokens.rt_b = await hub.run('B');
    const a = client('grpc', tokens.rt_a);
    await a.rpc.upsert({ items: [item({ key: 'c1', type: 'course' })] });
    expect([...hub.store.linksOf('A').keys()]).toEqual(['c1']);
    expect(hub.store.linksOf('B').size).toBe(0);
    // the connection the call names is none of its say: there is none to name
    await client('grpc', tokens.rt_b).rpc.upsert({
      items: [item({ key: 'c2', type: 'course' })],
    });
    expect([...hub.store.linksOf('A').keys()]).toEqual(['c1']);
    expect([...hub.store.linksOf('B').keys()]).toEqual(['c2']);
  });

  it('refuses a PutBlob whose sha256 is wrong, as DATA_LOSS, and keeps nothing', async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    const { rpc } = client('grpc', tokens.rt_a);
    await rpc.upsert({
      items: [item({ key: 'f', type: 'file', contentId: 'f@1' })],
    });
    await rpc.have({ contentIds: ['f@1'] });
    async function* parts(sha: string) {
      yield { part: { case: 'contentId' as const, value: 'f@1' } };
      yield { part: { case: 'data' as const, value: Buffer.from('pdf') } };
      yield { part: { case: 'sha256' as const, value: sha } };
    }
    const wrong = await rpc.putBlob(parts(sha256('other'))).catch((e) => e);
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
    const right = await rpc.putBlob(parts(sha256('pdf')));
    expect(right.sha256).toBe(sha256('pdf'));
  });

  it("answers the contract's reasons with the same ErrorInfo over every way in", async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    tokens.rt_p = await hub.run('P', { trusted: false });
    for (const protocol of ['grpc', 'connect-http1'] as const) {
      const { rpc } = client(protocol, tokens.rt_a);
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
    }
    // a personal run past its quota of 5 items
    const quota = await client('grpc', tokens.rt_p)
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
    for (const protocol of PROTOCOLS) {
      const lost = await client(protocol, tokens.rt_a)
        .rpc.upsert({ items: [item({ key: 'c', type: 'course' })] })
        .catch((e) => e);
      expect(hubReasonOf(lost)).toBe('RUN_LOST');
    }
    const unknown = await client('grpc', 'rt_nobody')
      .rpc.complete({ scope: '' })
      .catch((e) => e);
    expect(unknown.code).toBe(Code.Unauthenticated);
    expect(hubReasonOf(unknown)).toBeUndefined();
  });

  it('refuses a Finish of a run whose state moved on', async () => {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    const { rpc } = client('grpc', tokens.rt_a);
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
    it('hands out the run the queue gave, its connection with it', async () => {
      hub = await bootHub();
      hub.ports.connections.set('A', wikiConnection('A'));
      const queued = await hub.runs.request('A', 'schedule');
      for (const protocol of PROTOCOLS) {
        const { rpc } = client(protocol, KEY);
        const first = await rpc.nextRun({ waitSeconds: 1 });
        const second = await rpc.nextRun({ waitSeconds: 1 });
        if (protocol === 'grpc') {
          expect(first.grant).toMatchObject({
            runId: queued!.id,
            token: expect.stringMatching(/^rt_/),
            connection: {
              id: 'A',
              kind: 'token',
              settingsJson: '{"site":"wiki.example"}',
              secretsJson: '{"token":"secret"}',
              stateJson: '{"at":1}',
            },
          });
          expect(first.grant?.deadline).toBeDefined();
        }
        // none came in time
        expect(second.grant).toBeUndefined();
      }
    });

    it('waits no longer than RUN_LONG_POLL_SECONDS (50), nor a negative while', async () => {
      hub = await bootHub();
      const { rpc } = client('grpc', KEY);
      await rpc.nextRun({ waitSeconds: 600 });
      await rpc.nextRun({ waitSeconds: -5 });
      expect(hub.queue.waited.map((ms) => Math.round(ms / 1000))).toEqual([
        50, 0,
      ]);
    });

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
      const { rpc } = client('connect-http1', KEY);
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
        client('connect-http1', OTHER_KEY).rpc.openRun({ connectionId: 'c1' }),
      ).rejects.toMatchObject({ code: Code.NotFound });
    });

    it('takes what a pull connector announces, as its own', async () => {
      hub = await bootHub();
      const manifest = create(ManifestSchema, { connector: 'wiki' });
      await client('grpc', KEY).rpc.announce(manifest);
      expect(announced).toHaveLength(1);
      expect(announced[0].connectorId).toBe('wiki');
      expect(announced[0].manifest.connector).toBe('wiki');
      await client('grpc', OTHER_KEY).rpc.announce(manifest);
      expect(announced[1].connectorId).toBe('other');
    });
  });

  describe('who may call what', () => {
    it("takes a key for the connector's calls and a token for the run's, not the other way", async () => {
      hub = await bootHub();
      tokens.rt_a = await hub.run('A');
      for (const protocol of PROTOCOLS) {
        const byKey = client(protocol, KEY).rpc;
        const byToken = client(protocol, tokens.rt_a).rpc;
        await expect(byKey.complete({ scope: '' })).rejects.toMatchObject({
          code: Code.Unauthenticated,
        });
        await expect(byToken.nextRun({ waitSeconds: 0 })).rejects.toMatchObject(
          { code: Code.Unauthenticated },
        );
        await expect(
          client(protocol, 'ck_revoked').rpc.nextRun({ waitSeconds: 0 }),
        ).rejects.toMatchObject({ code: Code.Unauthenticated });
        await expect(
          client(protocol, '').rpc.nextRun({ waitSeconds: 0 }),
        ).rejects.toMatchObject({ code: Code.Unauthenticated });
      }
    });

    it('counts the calls of a key and of a run a minute, each its own', async () => {
      hub = await bootHub({ callsPerMinute: 3 });
      tokens.rt_a = await hub.run('A');
      tokens.rt_b = await hub.run('B');
      const key = client('grpc', KEY).rpc;
      for (let i = 0; i < 3; i++) await key.nextRun({ waitSeconds: 0 });
      await expect(key.nextRun({ waitSeconds: 0 })).rejects.toMatchObject({
        code: Code.ResourceExhausted,
      });
      // another connector's key, and a run, have their own
      await client('grpc', OTHER_KEY).rpc.nextRun({ waitSeconds: 0 });
      const a = client('grpc', tokens.rt_a).rpc;
      for (let i = 0; i < 3; i++) await a.complete({ scope: '' });
      await expect(a.complete({ scope: '' })).rejects.toMatchObject({
        code: Code.ResourceExhausted,
      });
      await client('grpc', tokens.rt_b).rpc.complete({ scope: '' });
    });
  });
});

describe('blobs over HTTP', () => {
  const put = (
    contentId: string,
    body: BodyInit,
    headers: Record<string, string> = {},
    token = tokens.rt_a,
  ) =>
    fetch(`${hub.httpUrl}/blobs/${encodeURIComponent(contentId)}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, ...headers },
      body,
      // a stream body is only sent with it
      ...({ duplex: 'half' } as object),
    });

  async function setup() {
    hub = await bootHub();
    tokens.rt_a = await hub.run('A');
    await client('grpc', tokens.rt_a).rpc.upsert({
      items: [item({ key: 'f', type: 'file', contentId: 'wiki/x:1@v 2' })],
    });
    await client('grpc', tokens.rt_a).rpc.have({
      contentIds: ['wiki/x:1@v 2'],
    });
  }

  it('stores the bytes under the content id and answers their sha256, with or without one sent', async () => {
    await setup();
    const answer = await put('wiki/x:1@v 2', Buffer.from('pdf'), {
      'x-unihub-sha256': sha256('pdf'),
    });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe(sha256('pdf'));
    expect(hub.store.refs[0].hash).toBe(sha256('pdf'));
  });

  it('answers the sha256 it computed for a stream, which has none to send', async () => {
    await setup();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('p'));
        controller.enqueue(Buffer.from('df'));
        controller.close();
      },
    });
    const answer = await put('wiki/x:1@v 2', stream);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe(sha256('pdf'));
  });

  it('refuses a sha256 that is not the bytes', async () => {
    await setup();
    const answer = await put('wiki/x:1@v 2', Buffer.from('pdf'), {
      'x-unihub-sha256': sha256('other'),
    });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({
      code: 'CONTENT_HASH_MISMATCH',
    });
    expect(hub.store.refs[0].hash).toBeNull();
    const bad = await put('wiki/x:1@v 2', Buffer.from('pdf'), {
      'x-unihub-sha256': 'xyz',
    });
    expect(bad.status).toBe(400);
  });

  it('answers 415 to a body of any type but octet-stream, and stores nothing', async () => {
    await setup();
    const json = await put('wiki/x:1@v 2', '{"a":1}', {
      'content-type': 'application/json',
    });
    expect(json.status).toBe(415);
    expect(hub.store.refs[0].hash).toBeNull();
    const typed = await put('wiki/x:1@v 2', Buffer.from('pdf'), {
      'content-type': 'application/octet-stream; charset=binary',
    });
    expect(typed.status).toBe(200);
  });

  it('takes no more than storage keeps', async () => {
    await setup();
    const answer = await put('wiki/x:1@v 2', Buffer.alloc(5000));
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ code: 'CONTENT_TOO_LARGE' });
  });

  it("answers 401 to a token that is none's, a key, or none, and 409 to a lost run", async () => {
    await setup();
    for (const token of ['rt_nobody', KEY, '']) {
      const answer = await put('wiki/x:1@v 2', Buffer.from('pdf'), {}, token);
      expect(answer.status).toBe(401);
    }
    const none = await fetch(`${hub.httpUrl}/blobs/x`, {
      method: 'PUT',
      body: 'x',
    });
    expect(none.status).toBe(401);
    await hub.lose(tokens.rt_a);
    const lost = await put('wiki/x:1@v 2', Buffer.from('pdf'));
    expect(lost.status).toBe(409);
    expect(await lost.json()).toMatchObject({ code: 'RUN_LOST' });
  });

  it("is counted against the run's calls", async () => {
    hub = await bootHub({ callsPerMinute: 2 });
    tokens.rt_a = await hub.run('A');
    expect((await put('x', Buffer.from('a'))).status).not.toBe(429);
    expect((await put('x', Buffer.from('a'))).status).not.toBe(429);
    expect((await put('x', Buffer.from('a'))).status).toBe(429);
  });
});

describe('the h2c server', () => {
  it('answers on its address and stops with the app, cutting what is in flight', async () => {
    hub = await bootHub();
    const { rpc } = client('grpc', KEY);
    await rpc.nextRun({ waitSeconds: 0 });
    await hub.app.close();
    await expect(rpc.nextRun({ waitSeconds: 0 })).rejects.toBeDefined();
  });

  it('is not started with no address, or where the API does not run', async () => {
    const none = new ConnectRouter(
      {} as never,
      { grpc: null } as never,
      { api: true } as never,
    );
    await none.onApplicationBootstrap();
    expect(none.port).toBeUndefined();
    const worker = new ConnectRouter(
      {} as never,
      { grpc: { host: '127.0.0.1', port: 0 } } as never,
      { api: false } as never,
    );
    await worker.onApplicationBootstrap();
    expect(worker.port).toBeUndefined();
    await none.onApplicationShutdown();
  });
});
