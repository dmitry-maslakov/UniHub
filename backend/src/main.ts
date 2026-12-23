import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { appConfig } from './app.config.js';
import { AppModule } from './app.module.js';
import { appOptions, configureApp } from './app.setup.js';
import { redisConfig } from './platform/redis/redis.config.js';
import { roleConfig } from './platform/role/role.config.js';
import { connectorKey } from './connections/cli/connector-key.js';
import { seedConnections } from './connections/cli/connections-seed.js';
import {
  exitCodeFor,
  MODELS_QUEUE,
  ModelsWorker,
  pendingJobs,
} from './processing/contracts.js';

// npm run connector:key -- <connector> [list | revoke <id>]: a key for an
// external connector, printed once, its keys, or one revoked; with
// APP_ROLE=api, so nothing else runs meanwhile
const CONNECTOR_KEY = 'connector-key';

// npm run connections:seed -- <file|->: groups, external connectors and
// groups' connections as a YAML document declares them; with APP_ROLE=api
const CONNECTIONS_SEED = 'connections-seed';

// npm run models:pending: prints how many jobs the heavy processors' queue
// has to do and exits 0 when there are some, 3 when there are none, so a
// CronJob starts a model only when it's needed. Plain BullMQ on Redis, not
// the app: nothing heavy loads, and nothing is run.
const MODELS_PENDING = 'models-pending';

async function modelsPending() {
  // fail fast: only a BullMQ Worker needs endless retries
  const connection = new Redis(redisConfig().url, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    connectTimeout: 3_000,
  });
  const queue = new Queue(MODELS_QUEUE, { connection });
  try {
    const pending = await pendingJobs(queue);
    console.log(pending);
    process.exitCode = exitCodeFor(pending);
  } finally {
    await queue.close();
    connection.disconnect();
  }
}

// A command run beside the app, in its pod (connector-key,
// connections-seed): the app's context, serving nothing. The ports are the
// running app's, so the metrics and the connectors' server stay off
function commandContext() {
  process.env.METRICS_PORT = '';
  process.env.GRPC_URL = '';
  return NestFactory.createApplicationContext(AppModule);
}

async function bootstrap() {
  // APP_ROLE may come from .env, which ConfigModule loads
  await ConfigModule.envVariablesLoaded;
  if (process.argv[2] === MODELS_PENDING) return modelsPending();
  if (process.argv[2] === CONNECTOR_KEY) {
    const app = await commandContext();
    await connectorKey(app, process.argv.slice(3));
    await app.close();
    return;
  }
  if (process.argv[2] === CONNECTIONS_SEED) {
    const app = await commandContext();
    await seedConnections(app, process.argv[3]);
    await app.close();
    return;
  }
  // either way with shutdown hooks: without them nothing closes on SIGTERM
  // (workers, outbox relay, db pools)
  if (roleConfig().models) {
    // the batch run: drains the heavy processors' queue and exits
    const run = await NestFactory.createApplicationContext(AppModule);
    run.enableShutdownHooks();
    Logger.log('models run started, serving no HTTP or gRPC', 'Models');
    if (await run.get(ModelsWorker).drained()) {
      Logger.log('the queue is drained', 'Models');
      await run.close();
      process.exit(0);
    }
    return;
  }
  if (!roleConfig().api) {
    // the worker: a standalone app, with no HTTP or gRPC server
    const worker = await NestFactory.createApplicationContext(AppModule);
    worker.enableShutdownHooks();
    Logger.log('worker started, serving no HTTP or gRPC', 'Worker');
    return;
  }
  const app = await NestFactory.create(AppModule, appOptions);
  app.enableShutdownHooks();
  await configureApp(app);
  await app.listen(app.get<ConfigType<typeof appConfig>>(appConfig.KEY).port);
}
await bootstrap();
