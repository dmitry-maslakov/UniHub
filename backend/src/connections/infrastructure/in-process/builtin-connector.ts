import { DiscoveryService } from '@nestjs/core';
import type {
  ConfigureRequest,
  ConfigureResponse,
  Manifest,
} from '@app/connector-kit';
import type { ConnectorTraits } from '../../domain/connector.js';

// A connector built into the hub: a Nest provider marked
// @BuiltinConnector(), called in process with the same messages a
// connector over the network gets (the proto's Connector service). The
// plugins' connectors carry the sdk's @Connector instead (SdkConnector).
// It's trusted unless it says otherwise: `@BuiltinConnector({ perUser:
// true })` is a connector every user connects for themselves, personal,
// and `confirms: false` one whose links no sync run confirms (ConnectorEntry)
export interface InProcessConnector {
  describe(): Manifest | Promise<Manifest>;
  configure(request: ConfigureRequest): Promise<ConfigureResponse>;
}

export const BuiltinConnector =
  DiscoveryService.createDecorator<Partial<ConnectorTraits>>();
