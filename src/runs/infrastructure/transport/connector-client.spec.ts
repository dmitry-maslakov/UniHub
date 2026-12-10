import { createServer, type Server } from 'node:http';
import { createServer as createH2Server } from 'node:http2';
import { once } from 'node:events';
import { create } from '@bufbuild/protobuf';
import type { ConnectRouter } from '@connectrpc/connect';
import { connectNodeAdapter } from '@connectrpc/connect-node';
import {
  ConfigureRequestSchema,
  Connector,
  ManifestSchema,
  RunGrantSchema,
  type ConfigureRequest,
  type RunGrant,
} from '@app/connector-kit';
import { guarded } from '@app/plugin-sdk/http.js';
import type { ConnectorEntry } from '../../../connections/contracts.js';
import { ConnectorUnavailableError } from '../../../connections/contracts.js';
import { ConnectConnectorClient } from './connector-client.js';

// a connector as a service: what it was asked, and what it answers
const asked = {
  configure: [] as ConfigureRequest[],
  sync: [] as RunGrant[],
};

const routes = (router: ConnectRouter) =>
  router.service(Connector, {
    describe: () =>
      create(ManifestSchema, { connector: 'wiki', title: 'Wiki' }),
    configure: (request) => {
      asked.configure.push(request);
      return { userError: `step ${request.step}` };
    },
    sync: (grant) => {
      asked.sync.push(grant);
      return {};
    },
  });

const servers: { close(): unknown }[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) s.close();
  asked.configure.length = 0;
  asked.sync.length = 0;
});

async function http1() {
  const server: Server = createServer(connectNodeAdapter({ routes }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

async function h2c() {
  const server = createH2Server(connectNodeAdapter({ routes }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

const entry = (
  transport: ConnectorEntry['transport'],
  trust: ConnectorEntry['trust'],
  url: string | null,
): ConnectorEntry => ({
  id: 'wiki',
  transport,
  trust,
  url,
  ownerUserId: trust === 'personal' ? 'u1' : null,
  perUser: false,
  confirms: true,
  manifest: null,
});

const client = (timeoutMs = 5000) =>
  new ConnectConnectorClient({
    grpc: null,
    maxMessageBytes: 1024,
    callsPerMinute: 10,
    callTimeoutMs: timeoutMs,
  });

const request = create(ConfigureRequestSchema, { kind: 'token', step: 's1' });

describe('ConnectConnectorClient', () => {
  it("calls an operator's service by gRPC: Describe, Configure and Sync", async () => {
    const url = await h2c();
    const wiki = entry('grpc', 'trusted', url);
    const transport = client();
    expect((await transport.describe(wiki)).connector).toBe('wiki');
    expect((await transport.configure(wiki, request)).userError).toBe(
      'step s1',
    );
    await transport.sync(
      wiki,
      create(RunGrantSchema, { runId: 'r1', token: 'rt_x' }),
    );
    expect(asked.sync.map((g) => g.runId)).toEqual(['r1']);
  });

  it("calls a trusted connector's address over HTTP/1.1, the hub's own network included", async () => {
    const url = await http1();
    const transport = client();
    const wiki = entry('http', 'trusted', url);
    expect((await transport.describe(wiki)).title).toBe('Wiki');
    expect((await transport.configure(wiki, request)).userError).toBe(
      'step s1',
    );
  });

  it('keeps a personal connector off addresses that are not public', async () => {
    const url = await http1();
    const transport = client();
    const mine = entry('http', 'personal', url);
    const refused = await transport.configure(mine, request).catch((e) => e);
    expect(refused).toBeInstanceOf(ConnectorUnavailableError);
    // it never got there
    expect(asked.configure).toHaveLength(0);
    await expect(transport.describe(mine)).rejects.toBeInstanceOf(
      ConnectorUnavailableError,
    );
    await expect(
      transport.sync(mine, create(RunGrantSchema)),
    ).rejects.toBeInstanceOf(ConnectorUnavailableError);
  });

  it("goes to a personal connector's address the guard lets in", async () => {
    const url = await http1();
    const transport = client();
    transport.guard = guarded({ allowIPAddressList: ['127.0.0.1'] });
    const answer = await transport.configure(
      entry('http', 'personal', url),
      request,
    );
    expect(answer.userError).toBe('step s1');
  });

  it('reaches a personal connector over HTTP only', async () => {
    await expect(
      client().configure(entry('grpc', 'personal', await h2c()), request),
    ).rejects.toBeInstanceOf(ConnectorUnavailableError);
  });

  it('answers a connector that is away, has no address or is no transport of this kind as unavailable, naming none of the call', async () => {
    const transport = client();
    const secret = create(ConfigureRequestSchema, {
      kind: 'token',
      answersJson: '{"token":"sekrit"}',
    });
    for (const wiki of [
      entry('http', 'trusted', 'http://127.0.0.1:1'),
      entry('http', 'trusted', null),
      entry('builtin', 'trusted', null),
    ]) {
      const error = await transport.configure(wiki, secret).catch((e) => e);
      expect(error).toBeInstanceOf(ConnectorUnavailableError);
      expect(error.message).not.toContain('sekrit');
      expect(error.failure).not.toContain('sekrit');
    }
  });

  it('stops waiting for a connector that does not answer', async () => {
    const server = createServer(() => {});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const error = await client(100)
      .configure(entry('http', 'trusted', url), request)
      .catch((e) => e);
    expect(error).toBeInstanceOf(ConnectorUnavailableError);
    expect(error.failure).toContain('DeadlineExceeded');
    server.closeAllConnections();
  });
});
