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
import { RunWriter } from '../../../catalog/contracts.js';
import {
  AnnounceManifestCommand,
  ConnectorOfKeyQuery,
} from '../../../connections/contracts.js';
import { ErrorsModule } from '../../../platform/errors/errors.module.js';
import { roleConfig } from '../../../platform/role/role.config.js';
import { BlobStore } from '../../../storage/contracts.js';
import { RunSessions } from '../../application/run-sessions.js';
import { Runs } from '../../application/runs.js';
import {
  config,
  connection as runConnection,
  FakeConnections,
  FakeLeases,
  FakeMetrics,
  FakeQueue,
  InMemoryRuns,
  runner,
} from '../../application/runs.fakes.js';
import type { RunConnection } from '../../application/ports.js';
import { BlobsController } from './blobs.controller.js';
import { CallerAuth } from './auth.interceptor.js';
import { CONNECT_PATH, ConnectExpress } from './connect-express.js';
import { ConnectRouter } from './connect-router.js';
import { ConnectRoutes } from './connect-routes.js';
import { HubService } from './hub.service.js';
import { KeyThrottle } from './key-throttle.js';
import { transportConfig } from './transport.config.js';
import { hashOfToken } from '../../domain/run-token.js';

// The Hub service over real sockets on fakes of what is behind it: the
// writer on in-memory tables, runs' own use cases (Runs, RunSessions) on
// in-memory fakes of their queue, leases and connections, the connectors'
// keys and what they announce. For the specs of the transports.

export const KEY = 'ck_the-key-of-wiki';
export const OTHER_KEY = 'ck_the-key-of-other';

// the queue, with how long each take was told to wait
export class WaitingQueue extends FakeQueue {
  readonly waited: number[] = [];

  override take(connectorId: string, lockToken: string, waitMs = 0) {
    this.waited.push(waitMs);
    return super.take(connectorId, lockToken);
  }
}

// a connection of the connector 'wiki', in its space unless it's someone's
export const wikiConnection = (
  id: string,
  { trusted = true, space, ...more }: Partial<RunConnection> = {},
) =>
  runConnection(id, 'wiki', {
    kind: 'token',
    trusted,
    space: space ?? (trusted ? 'wiki' : `p:${id}`),
    settings: { site: 'wiki.example' },
    secrets: { token: 'secret' },
    state: { at: 1 },
    ...more,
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
  const repo = new InMemoryRuns();
  const queue = new WaitingQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections([runner('wiki'), runner('other')]);
  const metrics = new FakeMetrics();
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
      {
        provide: Runs,
        useFactory: () =>
          new Runs(repo, queue, leases, ports, metrics, config()),
      },
      {
        provide: RunSessions,
        useFactory: (writer: RunWriter) =>
          new RunSessions(repo, queue, leases, ports, writer, metrics),
        inject: [RunWriter],
      },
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
  const runs = app.get(Runs);
  return {
    app,
    store,
    connections,
    log,
    blobs,
    repo,
    queue,
    leases,
    ports,
    runs,
    // A run of a connection of 'wiki' going, opened as a connector opens
    // one: its token
    async run(id: string, more: Partial<RunConnection> = {}) {
      ports.connections.set(id, wikiConnection(id, more));
      return (await runs.open('wiki', id)).token;
    },
    // its lease ran out
    async lose(token: string) {
      const run = [...repo.rows.values()].find(
        (r) => r.tokenHash === hashOfToken(token),
      );
      await leases.release(run!.id);
    },
    // the h2c server's address and the API's
    grpcUrl: `http://127.0.0.1:${router.port}`,
    httpUrl: `http://127.0.0.1:${port}${CONNECT_PATH}`,
  };
}
