import { DiscoveryService } from '@nestjs/core';
import type {
  ConfigureRequest,
  ConfigureResponse,
  Manifest,
} from '@app/connector-kit';

// A connector built into the hub: a Nest provider marked
// @BuiltinConnector(), called in process with the same messages a
// connector over the network gets (the proto's Connector service).
// Until the sdk (libs/plugin-sdk, v3) gives connectors this mark, it's
// here, the hub's side of it.
export interface InProcessConnector {
  describe(): Manifest | Promise<Manifest>;
  configure(request: ConfigureRequest): Promise<ConfigureResponse>;
}

export const BuiltinConnector = DiscoveryService.createDecorator<void>();
