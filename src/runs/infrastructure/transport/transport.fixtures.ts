import type { INestApplication } from '@nestjs/common';
import { CommandHandler, CqrsModule, QueryHandler } from '@nestjs/cqrs';
import type { ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorageService } from '@nestjs/throttler';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { ClsModule } from 'nestjs-cls';
import { InMemoryBlobs } from '../../../../test/in-memory-blobs.js';
import {
  InMemoryConnections,
  InMemoryRunLog,
  InMemoryRunStore,
} from '../../../catalog/application/run-writer.fakes.js';
import {
  ConnectionFacts,
  RunLog,
} from '../../../catalog/application/run.ports.js';
import { RunStore } from '../../../catalog/domain/run/run.store.js';
import { catalogConfig } from '../../../catalog/catalog.config.js';
import { RunWriter, type RunCtx } from '../../../catalog/contracts.js';
import {
  AnnounceManifestCommand,
  ConnectorOfKeyQuery,
} from '../../../connections/contracts.js';
import { ErrorsModule } from '../../../platform/errors/errors.module.js';
import { roleConfig } from '../../../platform/role/role.config.js';
import { BlobStore } from '../../../storage/contracts.js';
import {
  RunAccess,
  RunLostError,
  type ConnectionSummary,
  type GrantedRun,
} from '../../application/run-access.js';
import { BlobsController } from './blobs.controller.js';
import { CallerAuth } from './auth.interceptor.js';
import { CONNECT_PATH, ConnectExpress } from './connect-express.js';
import { ConnectRouter } from './connect-router.js';
import { ConnectRoutes } from './connect-routes.js';
import { HubService } from './hub.service.js';
import { KeyThrottle } from './key-throttle.js';
import { transportConfig } from './transport.config.js';

// The Hub service over real sockets on fakes of what is behind it: the
// writer on in-memory tables, a run queue of a few runs set up by hand,
// the connectors' keys and what they announce. For the specs of the
// transports.

export const KEY = 'ck_the-key-of-wiki';
export const OTHER_KEY = 'ck_the-key-of-other';

export class FakeRunAccess extends RunAccess {
  readonly runs = new Map<string, RunCtx>();
  readonly lost = new Set<string>();
  // runs whose lease is gone, by run id
  readonly lostRuns = new Set<string>();
  readonly queue: GrantedRun[] = [];
  readonly expected: { run: string; hash: string }[] = [];
  readonly opened: string[] = [];
  // the connections the connector has
  connectionsOf: ConnectionSummary[] = [];
  // how long next() waited, for the cap on a long poll
  waited: number[] = [];

  // a run the queue knows by its token
  add(token: string, ctx: RunCtx) {
    this.runs.set(token, ctx);
  }

  async next(connectorId: string, wait: number, signal: AbortSignal) {
    this.waited.push(wait);
    void connectorId;
    void signal;
    return this.queue.shift() ?? null;
  }

  async connections() {
    return this.connectionsOf;
  }

  async open(connectorId: string, connectionId: string) {
    this.opened.push(`${connectorId}:${connectionId}`);
    return grant(`rt_open-${connectionId}`, connectionId);
  }

  async resolve(token: string) {
    if (this.lost.has(token)) throw new RunLostError();
    const ctx = this.runs.get(token) ?? null;
    if (ctx) await this.renew(ctx);
    return ctx;
  }

  async renew(ctx: RunCtx) {
    if (this.lostRuns.has(ctx.runId)) throw new RunLostError();
  }

  async expectState(ctx: RunCtx, expected: string) {
    this.expected.push({ run: ctx.runId, hash: expected });
    if (expected === 'stale') throw new RunLostError();
  }
}

export const grant = (token: string, connectionId: string): GrantedRun => ({
  runId: `run-of-${connectionId}`,
  token,
  connection: {
    id: connectionId,
    kind: 'token',
    settings: { site: 'wiki.example' },
    secrets: { token: 'secret' },
    state: { at: 1 },
  },
  deadline: new Date('2030-01-01T00:00:00Z'),
});

export const runCtx = (connectionId: string, trusted = true): RunCtx => ({
  runId: `run-of-${connectionId}`,
  connectionId,
  space: trusted ? 'wiki' : `p:${connectionId}`,
  trusted,
  topType: 'course',
});

@QueryHandler(ConnectorOfKeyQuery)
class KeyHandler implements IQueryHandler<ConnectorOfKeyQuery> {
  async execute({ key }: ConnectorOfKeyQuery) {
    return key === KEY ? 'wiki' : key === OTHER_KEY ? 'other' : null;
  }
}

export const announced: AnnounceManifestCommand[] = [];

@CommandHandler(AnnounceManifestCommand)
class AnnounceHandler implements ICommandHandler<AnnounceManifestCommand> {
  async execute(command: AnnounceManifestCommand) {
    announced.push(command);
  }
}

// calls a minute a key or a run may make in the specs, unless one says
const CALLS = 600;

export async function bootHub({
  callsPerMinute = CALLS,
  maxBytes = 4096,
}: { callsPerMinute?: number; maxBytes?: number } = {}) {
  const store = new InMemoryRunStore();
  const connections = new InMemoryConnections();
  const log = new InMemoryRunLog();
  const blobs = new InMemoryBlobs({ maxBytes });
  const access = new FakeRunAccess();
  announced.length = 0;
  const module = await Test.createTestingModule({
    imports: [
      CqrsModule.forRoot(),
      ErrorsModule,
      ConfigModule.forRoot({ ignoreEnvFile: true }),
      ClsModule.forRoot({
        plugins: [
          new ClsPluginTransactional({
            adapter: new NoOpTransactionalAdapter({
              tx: {},
              disableWarning: true,
            }),
          }),
        ],
      }),
    ],
    controllers: [BlobsController],
    providers: [
      RunWriter,
      { provide: RunStore, useValue: store },
      { provide: ConnectionFacts, useValue: connections },
      { provide: RunLog, useValue: log },
      { provide: BlobStore, useValue: blobs },
      {
        provide: catalogConfig.KEY,
        useValue: { personalMaxItems: 5, personalMaxBytes: 100 },
      },
      { provide: RunAccess, useValue: access },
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
      ConnectRoutes,
      ConnectRouter,
      ConnectExpress,
      KeyHandler,
      AnnounceHandler,
    ],
  }).compile();
  const app: INestApplication = module.createNestApplication({
    bodyParser: false,
  });
  app.setGlobalPrefix('api');
  app.use(CONNECT_PATH, app.get(ConnectExpress).middleware);
  await app.init();
  await app.listen(0, '127.0.0.1');
  const router = app.get(ConnectRouter);
  const { port } = app.getHttpServer().address() as { port: number };
  return {
    app,
    store,
    connections,
    log,
    blobs,
    access,
    // the h2c server's address and the API's
    grpcUrl: `http://127.0.0.1:${router.port}`,
    httpUrl: `http://127.0.0.1:${port}${CONNECT_PATH}`,
  };
}
