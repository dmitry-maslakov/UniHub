import { once } from 'node:events';
import { createServer, type Http2Server, type Http2Session } from 'node:http2';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { connectNodeAdapter } from '@connectrpc/connect-node';
import { roleConfig } from '../../../platform/role/role.config.js';
import { ConnectRoutes } from './connect-routes.js';
import { transportConfig } from './transport.config.js';

// The server connectors reach the hub on, apart from the HTTP API
// (connectors-v3.md, §8): gRPC, gRPC-web and Connect over h2c, on GRPC_URL.
// Without TLS, so it is for a private network or behind a TLS proxy; only
// where the API runs, and only when GRPC_URL names an address.
@Injectable()
export class ConnectRouter
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ConnectRouter.name);
  private server?: Http2Server;
  private readonly sessions = new Set<Http2Session>();

  constructor(
    private readonly routes: ConnectRoutes,
    @Inject(transportConfig.KEY)
    private readonly config: ConfigType<typeof transportConfig>,
    @Inject(roleConfig.KEY)
    private readonly role: ConfigType<typeof roleConfig>,
  ) {}

  // the port it listens on, once it does
  get port() {
    const address = this.server?.address();
    return address && typeof address === 'object' ? address.port : undefined;
  }

  async onApplicationBootstrap() {
    const { grpc } = this.config;
    if (!this.role.api || !grpc) return;
    const server = createServer(
      connectNodeAdapter({
        ...this.routes.options,
        routes: this.routes.routes,
      }),
    );
    server.on('session', (session) => {
      this.sessions.add(session);
      session.once('close', () => this.sessions.delete(session));
    });
    server.listen(grpc.port, grpc.host);
    await once(server, 'listening');
    this.server = server;
    this.logger.log(`connectors reach the hub on ${grpc.host}:${this.port}`);
  }

  // A run in flight is cut, not waited for: Nest has no timeout for a
  // graceful stop, so a stalled upload would hold up the whole shutdown, and
  // an upload cut is safe (the sha256 comes at its end, the connector sends
  // again). A long poll is one that ends.
  async onApplicationShutdown() {
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    const closed = once(server, 'close');
    server.close();
    for (const session of this.sessions) session.destroy();
    await closed;
  }
}
