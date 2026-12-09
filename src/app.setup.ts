import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { mcp } from './access/contracts.js';
import { appConfig } from './app.config.js';
import { CONNECT_PATH, ConnectExpress } from './runs/contracts.js';

// How the HTTP app is set up, shared by main.ts and the e2e apps so they
// can't drift apart.

// Better Auth reads raw request bodies; the auth module parses the rest
export const appOptions: NestApplicationOptions = { bodyParser: false };

// The microservices (MCP) all start here, as they must before the app
// listens.
export async function configureApp(app: INestApplication) {
  const { trustProxy } = app.get<ConfigType<typeof appConfig>>(appConfig.KEY);
  // behind caddy, the client's address comes from X-Forwarded-For
  (app as NestExpressApplication).set('trust proxy', trustProxy);
  app.use(helmet());
  // Connect over HTTP for the connectors that can't reach the gRPC port
  // (runs); a path of the Hub service only, the blobs under it are a
  // controller's. Before the global prefix, which is the controllers'
  app.use(CONNECT_PATH, app.get(ConnectExpress).middleware);
  // The auth module has already put /api/auth on the prefix's exclude list,
  // which options here replace: so it's named again, beside OAuth's
  // discovery documents, which clients look for at the root (identity's
  // WellKnownController)
  app.setGlobalPrefix('api', {
    exclude: ['api/auth', 'api/auth/*path', '.well-known/*path'],
  });
  // OpenAPI at /api/docs; sign in under /api/auth (Better Auth)
  SwaggerModule.setup('api/docs', app, () =>
    SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('UniHub')
        // a session token from /api/auth; the browser's cookie works too
        .addBearerAuth()
        .build(),
    ),
  );
  // MCP runs as a microservice strategy on the same HTTP server; its route is
  // a guarded controller in access (/api/mcp)
  mcp.setHttpAdapter(app.getHttpAdapter());
  app.connectMicroservice({ strategy: mcp });
  await app.startAllMicroservices();
}
