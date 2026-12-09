import { Injectable } from '@nestjs/common';
import type { ConfigureRequest, RunGrant } from '@app/connector-kit';
import { ConnectConnectorClient } from '../../runs/contracts.js';
import { ConnectorTransport } from '../application/ports.js';
import type { ConnectorEntry } from '../domain/connector.js';
import { InProcessTransport } from './in-process/in-process.transport.js';

// The hub's one way of calling a connector: by the transport it is
// reached by (connectors-v3.md, §2), the same calls for every one. A
// built-in connector is called in the hub's process, an operator's or
// someone's own by the Connect client.
@Injectable()
export class TransportRouter extends ConnectorTransport {
  constructor(
    private readonly inProcess: InProcessTransport,
    private readonly remote: ConnectConnectorClient,
  ) {
    super();
  }

  private by(connector: ConnectorEntry): ConnectorTransport {
    return connector.transport === 'builtin' ? this.inProcess : this.remote;
  }

  configure(connector: ConnectorEntry, request: ConfigureRequest) {
    return this.by(connector).configure(connector, request);
  }

  describe(connector: ConnectorEntry) {
    return this.by(connector).describe(connector);
  }

  sync(connector: ConnectorEntry, grant: RunGrant) {
    return this.by(connector).sync(connector, grant);
  }
}
