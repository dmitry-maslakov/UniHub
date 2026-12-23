import { Injectable } from '@nestjs/common';
import type { ConfigureRequest } from '@app/connector-kit';
import { ConnectorTransport } from '../../application/ports.js';
import type { ConnectorEntry } from '../../domain/connector.js';
import { ConnectorUnavailableError } from '../../domain/errors.js';
import { NestBuiltinConnectors } from './nest-builtin-connectors.js';

// Calls a built-in connector in the hub's process: the only kind the hub
// calls.
@Injectable()
export class InProcessTransport extends ConnectorTransport {
  constructor(private readonly builtin: NestBuiltinConnectors) {
    super();
  }

  async configure(connector: ConnectorEntry, request: ConfigureRequest) {
    return (await this.found(connector)).configure(request);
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
}
