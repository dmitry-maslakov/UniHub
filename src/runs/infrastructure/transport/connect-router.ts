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
import type { ConnectRouter as Router } from '@connectrpc/connect';
import { connectNodeAdapter } from '@connectrpc/connect-node';
import { Hub } from '@app/connector-kit';
import { roleConfig } from '../../../platform/role/role.config.js';
import { authInterceptor, CallerAuth } from './auth.interceptor.js';
import { errorsInterceptor } from './errors.js';
import { HubService } from './hub.service.js';
import { transportConfig } from '../../../connections/contracts.js';

// The Hub service as every way in serves it: the refusals it answers by,
// who the caller is, and the size of a message
export const hubOptions = (
  hub: HubService,
  auth: CallerAuth,
  maxMessageBytes: number,
) => ({
  // errors outermost, so the refusals of the auth after it are theirs
  interceptors: [errorsInterceptor, authInterceptor(auth)],
  readMaxBytes: maxMessageBytes,
  writeMaxBytes: maxMessageBytes,
  routes: (router: Router) => router.service(Hub, hub.implementation),
});

// The server connectors in the cluster reach the hub on (connectors-v3.md,
// §8): the Hub service over gRPC (and Connect) on h2c, on GRPC_URL; one
// outside comes through the API (ConnectExpress). Without TLS, so it is for
// a private network or behind a TLS proxy; only where the API runs, and only
// when GRPC_URL names an address.
@Injectable()
export class ConnectRouter
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ConnectRouter.name);
  private server?: Http2Server;
  private readonly sessions = new Set<Http2Session>();

  constructor(
    private readonly hub: HubService,
    private readonly auth: CallerAuth,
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
    const { grpc, maxMessageBytes } = this.config;
    if (!this.role.api || !grpc) return;
    const server = createServer(
      connectNodeAdapter(hubOptions(this.hub, this.auth, maxMessageBytes)),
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
  // again).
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
