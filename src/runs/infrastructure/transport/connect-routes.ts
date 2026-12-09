import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { ConnectRouter } from '@connectrpc/connect';
import { Hub } from '@app/connector-kit';
import { authInterceptor, CallerAuth } from './auth.interceptor.js';
import { errorsInterceptor } from './errors.js';
import { HubService } from './hub.service.js';
import { transportConfig } from './transport.config.js';

// The Hub service and what every way in to it shares (connectors-v3.md,
// §8): the refusals it answers by, who the caller is, and the size of a
// message. The h2c server and the Express adapter are made of these.
@Injectable()
export class ConnectRoutes {
  readonly options;

  constructor(
    private readonly hub: HubService,
    auth: CallerAuth,
    @Inject(transportConfig.KEY)
    config: ConfigType<typeof transportConfig>,
  ) {
    this.options = {
      // errors outermost, so the refusals of the auth after it are theirs
      interceptors: [errorsInterceptor, authInterceptor(auth)],
      readMaxBytes: config.maxMessageBytes,
      writeMaxBytes: config.maxMessageBytes,
    };
  }

  readonly routes = (router: ConnectRouter) => {
    router.service(Hub, this.hub.implementation);
  };
}
