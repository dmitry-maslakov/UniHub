import { Injectable } from '@nestjs/common';
import type { ConfigureRequest, RunGrant } from '@app/connector-kit';
import { ConnectorTransport } from '../../application/ports.js';
import type { ConnectorEntry } from '../../domain/connector.js';
import { ConnectorUnavailableError } from '../../domain/errors.js';
import { NestBuiltinConnectors } from './nest-builtin-connectors.js';

// Calls a built-in connector in the hub's process. One reached over gRPC
// or HTTP (an operator's, someone's own) is the Connect client's, which the
// TransportRouter picks for it.
@Injectable()
export class InProcessTransport extends ConnectorTransport {
  constructor(private readonly builtin: NestBuiltinConnectors) {
    super();
  }

  async configure(connector: ConnectorEntry, request: ConfigureRequest) {
    return (await this.found(connector)).configure(request);
  }

  async describe(connector: ConnectorEntry) {
    return (await this.found(connector)).describe();
  }

  private async found(connector: ConnectorEntry) {
    const found =
      connector.transport === 'builtin'
        ? await this.builtin.find(connector.id)
        : null;
    if (!found)
      throw new ConnectorUnavailableError(
        connector.id,
        `no ${connector.transport} transport`,
      );
    return found;
  }

  // A built-in connector's runs go in process (runs' Executor), never
  // through Sync
  async sync(connector: ConnectorEntry, _grant: RunGrant): Promise<never> {
    throw new ConnectorUnavailableError(
      connector.id,
      'a built-in connector runs in the hub, it is not called',
    );
  }
}
