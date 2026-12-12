import type { IncomingMessage, ServerResponse } from 'node:http';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { connectNodeAdapter } from '@connectrpc/connect-node';
import { Hub } from '@app/connector-kit';
import { CallerAuth } from './auth.interceptor.js';
import { hubOptions } from './connect-router.js';
import { HubService } from './hub.service.js';
import { transportConfig } from '../../../connections/contracts.js';

// Where the API serves the Hub service by Connect over HTTP/1.1 (unary
// calls, JSON or binary), for a connector outside the cluster, through the
// public HTTPS. PutBlob streams from the client, which HTTP/1.1 can't: its
// bytes go by PUT under the same path (BlobsController).
export const CONNECT_PATH = '/api/connector/v2';

// Connect's handler as an Express middleware, mounted by configureApp. A path
// that isn't a call of the Hub (the blobs) goes on to the routes after it.
@Injectable()
export class ConnectExpress {
  readonly middleware: (
    req: IncomingMessage,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ) => void;

  constructor(
    hub: HubService,
    auth: CallerAuth,
    @Inject(transportConfig.KEY)
    config: ConfigType<typeof transportConfig>,
  ) {
    const handler = connectNodeAdapter({
      ...hubOptions(hub, auth, config.maxMessageBytes),
      grpc: false,
      grpcWeb: false,
    });
    // mounted on CONNECT_PATH, Express has taken it off the url
    const calls = `/${Hub.typeName}/`;
    this.middleware = (req, res, next) =>
      req.url?.startsWith(calls) ? handler(req, res) : next();
  }
}
