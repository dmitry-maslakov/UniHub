import type { Agent as HttpAgent } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  Code,
  ConnectError,
  createClient,
  type CallOptions,
  type Client,
  type Transport,
} from '@connectrpc/connect';
import {
  createConnectTransport,
  createGrpcTransport,
} from '@connectrpc/connect-node';
import { create } from '@bufbuild/protobuf';
import { EmptySchema } from '@bufbuild/protobuf/wkt';
import {
  Connector,
  type ConfigureRequest,
  type RunGrant,
} from '@app/connector-kit';
import { portalRequests } from '@app/plugin-sdk';
import {
  ConnectorTransport,
  ConnectorUnavailableError,
  type ConnectorEntry,
} from '../../../connections/contracts.js';
import { transportConfig } from './transport.config.js';

// an answer of a connector isn't one for a form or a manifest past this
const MAX_ANSWER_BYTES = 1024 * 1024;

// What the guard that keeps a connection off the hub's own network is made
// of: agents that check the address each connection goes to
export interface Guard {
  httpAgent: HttpAgent;
  httpsAgent: HttpsAgent;
}

// How the hub calls a connector that isn't built in (connectors-v3.md, §2,
// §5, §8): Describe, Configure and Sync, by gRPC for an operator's service
// or Connect over HTTP/1.1 for one at an address. The rules are the
// built-in ones': the same calls, the same refusals. A personal connector is
// someone's code at an address they gave, so the hub reaches it only
// through the SSRF guard (the sdk's, the one every portal request goes
// through): an address that isn't public is refused, at every redirect and
// after every lookup. A call that fails is ConnectorUnavailableError, which
// names none of what was in it.
@Injectable()
export class ConnectConnectorClient extends ConnectorTransport {
  // an operator's service is one h2 channel, kept; `guard` is what personal
  // connectors go through, as the specs set it
  guard: Guard = portalRequests;
  private readonly channels = new Map<string, Transport>();

  constructor(
    @Inject(transportConfig.KEY)
    private readonly config: ConfigType<typeof transportConfig>,
  ) {
    super();
  }

  configure(connector: ConnectorEntry, request: ConfigureRequest) {
    return this.call(connector, (client, options) =>
      client.configure(request, options),
    );
  }

  describe(connector: ConnectorEntry) {
    return this.call(connector, (client, options) =>
      client.describe(create(EmptySchema), options),
    );
  }

  async sync(connector: ConnectorEntry, grant: RunGrant) {
    await this.call(connector, (client, options) =>
      client.sync(grant, options),
    );
  }

  private async call<T>(
    connector: ConnectorEntry,
    send: (
      client: Client<typeof Connector>,
      options: CallOptions,
    ) => Promise<T>,
  ) {
    try {
      return await send(createClient(Connector, this.transportOf(connector)), {
        timeoutMs: this.config.callTimeoutMs,
      });
    } catch (error) {
      throw new ConnectorUnavailableError(connector.id, failureOf(error));
    }
  }

  private transportOf(connector: ConnectorEntry): Transport {
    const { url } = connector;
    if (!url) throw new Error('it has no address');
    if (connector.transport === 'grpc') {
      // an h2 channel can't be put through the guard
      if (connector.trust === 'personal')
        throw new Error('a personal connector is reached over HTTP');
      let channel = this.channels.get(connector.id);
      if (!channel) {
        channel = createGrpcTransport({
          baseUrl: url,
          readMaxBytes: MAX_ANSWER_BYTES,
        });
        this.channels.set(connector.id, channel);
      }
      return channel;
    }
    if (connector.transport !== 'http')
      throw new Error(`no ${connector.transport} transport`);
    return createConnectTransport({
      baseUrl: url,
      httpVersion: '1.1',
      readMaxBytes: MAX_ANSWER_BYTES,
      nodeOptions:
        connector.trust === 'personal'
          ? {
              agent: url.startsWith('https:')
                ? this.guard.httpsAgent
                : this.guard.httpAgent,
            }
          : undefined,
    });
  }
}

// What went wrong, for the log: the call's code or the socket's, never the
// words of a connector (a personal one's are anything) nor of the request
function failureOf(error: unknown) {
  if (error instanceof ConnectError)
    return `${Code[error.code]}${causeOf(error.cause)}`;
  return error instanceof Error ? error.message : 'failed';
}

const causeOf = (cause: unknown) =>
  cause instanceof Error && 'code' in cause ? ` (${String(cause.code)})` : '';
