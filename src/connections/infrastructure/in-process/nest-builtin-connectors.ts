import { Inject, Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { ConfigType } from '@nestjs/config';
import { connectorsByName, singleton } from '@app/plugin-sdk/host.js';
import { transportConfig } from '../../../runs/infrastructure/transport/transport.config.js';
import {
  BuiltinConnectors,
  type FoundBuiltin,
} from '../../application/ports.js';
import {
  DEFAULT_TRAITS,
  type ConnectorTraits,
} from '../../domain/connector.js';
import {
  BuiltinConnector,
  type InProcessConnector,
} from './builtin-connector.js';
import { SdkConnector } from './sdk-connector.js';

interface Builtin {
  connector: InProcessConnector;
  traits: ConnectorTraits;
}

// The providers marked @BuiltinConnector() and the plugins' connectors
// (the sdk's @Connector, as runs finds them, trusted), by the name each
// describes itself by, with what the decorator declares of it
@Injectable()
export class NestBuiltinConnectors extends BuiltinConnectors {
  private builtins?: Promise<Map<string, Builtin>>;

  constructor(
    private readonly discovery: DiscoveryService,
    @Inject(transportConfig.KEY)
    private readonly config: ConfigType<typeof transportConfig>,
  ) {
    super();
  }

  private byName() {
    this.builtins ??= (async () => {
      const byName = new Map<string, Builtin>();
      const add = (name: string, builtin: Builtin) => {
        if (byName.has(name))
          throw new Error(`two built-in connectors are named "${name}"`);
        byName.set(name, builtin);
      };
      for (const wrapper of this.discovery.getProviders({
        metadataKey: BuiltinConnector.KEY,
      })) {
        const connector = singleton<InProcessConnector>(wrapper);
        const declared = this.discovery.getMetadataByDecorator(
          BuiltinConnector,
          wrapper,
        );
        add((await connector.describe()).connector, {
          connector,
          traits: { ...DEFAULT_TRAITS, ...declared },
        });
      }
      for (const [name, source] of connectorsByName(this.discovery))
        add(name, {
          connector: new SdkConnector(source, this.config.callTimeoutMs),
          traits: DEFAULT_TRAITS,
        });
      return byName;
    })();
    return this.builtins;
  }

  async found(): Promise<FoundBuiltin[]> {
    const builtins = [...(await this.byName()).values()];
    return Promise.all(
      builtins.map(async ({ connector, traits }) => ({
        manifest: await connector.describe(),
        traits,
      })),
    );
  }

  async find(name: string) {
    return (await this.byName()).get(name)?.connector ?? null;
  }
}
