import { Injectable } from '@nestjs/common';
import type { ConfigureRequest, RunGrant } from '@app/connector-kit';
import { ConnectorTransport } from '../../application/ports.js';
import type { ConnectorEntry } from '../../domain/connector.js';
import { ConnectorUnavailableError } from '../../domain/errors.js';
import { NestBuiltinConnectors } from './nest-builtin-connectors.js';

// Calls a built-in connector in the hub's process. One reached over gRPC
// or HTTP (an operator's, someone's own) has no transport here yet: the
// Connect client, with the SSRF guard for personal ones, comes with the
// transports (connectors-v3-plan.md, step 7), as another adapter of the
// same port.
@Injectable()
export class InProcessTransport extends ConnectorTransport {
  constructor(private readonly builtin: NestBuiltinConnectors) {
    super();
  }

  async configure(connector: ConnectorEntry, request: ConfigureRequest) {
    const found =
      connector.transport === 'builtin'
        ? await this.builtin.find(connector.id)
        : null;
    if (!found)
      throw new ConnectorUnavailableError(
        connector.id,
        `no ${connector.transport} transport`,
      );
    return found.configure(request);
  }

  // A built-in connector's runs go in process (runs' executor), never
  // through Sync; one reached over the network has no transport here yet
  async sync(connector: ConnectorEntry, _grant: RunGrant): Promise<void> {
    throw new ConnectorUnavailableError(
      connector.id,
      connector.transport === 'builtin'
        ? 'a built-in connector runs in process'
        : `no ${connector.transport} transport`,
    );
  }
}
