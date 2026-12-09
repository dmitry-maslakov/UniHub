import type { IncomingMessage, ServerResponse } from 'node:http';
import { Injectable } from '@nestjs/common';
import { connectNodeAdapter } from '@connectrpc/connect-node';
import { Hub } from '@app/connector-kit';
import { ConnectRoutes } from './connect-routes.js';

// where the API serves Connect over HTTP: unary calls on HTTP/1.1, for the
// connectors the hub can't call and that can't reach the gRPC port (a
// personal one, one behind NAT) through the public HTTPS (connectors-v3.md,
// §8). A blob goes by PUT there (BlobsController).
export const CONNECT_PATH = '/api/connector/v2';

// Connect's handler as an Express middleware, mounted by configureApp. A path
// that isn't a call of the Hub (the blobs, under the same prefix) goes on to
// the routes after it.
@Injectable()
export class ConnectExpress {
  readonly middleware: (
    req: IncomingMessage,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ) => void;

  constructor(routes: ConnectRoutes) {
    // http1 has no streams from the client, and gRPC is h2's: Connect only
    const handler = connectNodeAdapter({
      ...routes.options,
      routes: routes.routes,
      grpc: false,
      grpcWeb: false,
    });
    // mounted on CONNECT_PATH, Express has taken it off the url
    const hub = `/${Hub.typeName}/`;
    this.middleware = (req, res, next) =>
      req.url?.startsWith(hub) ? handler(req, res) : next();
  }
}
