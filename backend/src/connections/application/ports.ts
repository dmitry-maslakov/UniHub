import type {
  ConfigureRequest,
  ConfigureResponse,
  Manifest,
} from '@app/connector-kit';
import type { ConnectorEntry, ConnectorTraits } from '../domain/connector.js';

// a built-in connector as it describes itself, and what it declares it is
export interface FoundBuiltin {
  manifest: Manifest;
  traits: ConnectorTraits;
}

// The connectors built into the hub, as they describe themselves
export abstract class BuiltinConnectors {
  abstract found(): Promise<FoundBuiltin[]>;
}

// How the hub calls a built-in connector, in its own process: an external
// one is never called, it calls the hub. ConnectorUnavailableError when it
// can't be asked.
export abstract class ConnectorTransport {
  abstract configure(
    connector: ConnectorEntry,
    request: ConfigureRequest,
  ): Promise<ConfigureResponse>;
}
