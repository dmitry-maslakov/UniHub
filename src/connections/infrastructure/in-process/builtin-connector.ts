import { DiscoveryService } from '@nestjs/core';
import type {
  ConfigureRequest,
  ConfigureResponse,
  Manifest,
} from '@app/connector-kit';

// A connector built into the hub: a Nest provider marked
// @BuiltinConnector(), called in process with the same messages a
// connector over the network gets (the proto's Connector service). The
// plugins' connectors carry the sdk's @Connector instead (SdkConnector).
export interface InProcessConnector {
  describe(): Manifest | Promise<Manifest>;
  configure(request: ConfigureRequest): Promise<ConfigureResponse>;
}

export const BuiltinConnector = DiscoveryService.createDecorator<void>();
