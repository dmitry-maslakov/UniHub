import { Inject, Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { ConfigType } from '@nestjs/config';
import type { Manifest } from '@app/connector-kit';
import { connectorsByName, singleton } from '@app/plugin-sdk/host.js';
import { transportConfig } from '../../../runs/contracts.js';
import { BuiltinConnectors } from '../../application/ports.js';
import {
  BuiltinConnector,
  type InProcessConnector,
} from './builtin-connector.js';
import { SdkConnector } from './sdk-connector.js';

// The providers marked @BuiltinConnector() and the plugins' connectors
// (the sdk's @Connector, as runs finds them), by the name each describes
// itself by
@Injectable()
export class NestBuiltinConnectors extends BuiltinConnectors {
  private found?: Promise<Map<string, InProcessConnector>>;

  constructor(
    private readonly discovery: DiscoveryService,
    @Inject(transportConfig.KEY)
    private readonly config: ConfigType<typeof transportConfig>,
  ) {
    super();
  }

  private byName() {
    this.found ??= (async () => {
      const byName = new Map<string, InProcessConnector>();
      const add = (name: string, connector: InProcessConnector) => {
        if (byName.has(name))
          throw new Error(`two built-in connectors are named "${name}"`);
        byName.set(name, connector);
      };
      for (const wrapper of this.discovery.getProviders({
        metadataKey: BuiltinConnector.KEY,
      })) {
        const connector = singleton<InProcessConnector>(wrapper);
        add((await connector.describe()).connector, connector);
      }
      for (const [name, source] of connectorsByName(this.discovery))
        add(name, new SdkConnector(source, this.config.callTimeoutMs));
      return byName;
    })();
    return this.found;
  }

  async manifests(): Promise<Manifest[]> {
    const connectors = [...(await this.byName()).values()];
    return Promise.all(connectors.map(async (c) => c.describe()));
  }

  async find(name: string) {
    return (await this.byName()).get(name) ?? null;
  }
}
