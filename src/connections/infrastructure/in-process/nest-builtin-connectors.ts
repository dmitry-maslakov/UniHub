import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import type { Manifest } from '@app/connector-kit';
import { discover } from '@app/plugin-sdk/host.js';
import { BuiltinConnectors } from '../../application/ports.js';
import {
  BuiltinConnector,
  type InProcessConnector,
} from './builtin-connector.js';
import { SdkConnector } from './sdk-connector.js';

// a transient provider's instance is a placeholder whose constructor never
// ran, a request-scoped one has one per request
function singleton(wrapper: InstanceWrapper) {
  if (
    !wrapper.isDependencyTreeStatic() ||
    wrapper.isTransient ||
    !wrapper.instance
  )
    throw new Error(`connector ${wrapper.name} must be a singleton`);
}

// The providers marked @BuiltinConnector() and the plugins' connectors
// (the sdk's @Connector), by the name each describes itself by
@Injectable()
export class NestBuiltinConnectors extends BuiltinConnectors {
  private found?: Promise<Map<string, InProcessConnector>>;

  constructor(private readonly discovery: DiscoveryService) {
    super();
  }

  private byName() {
    this.found ??= (async () => {
      const byName = new Map<string, InProcessConnector>();
      for (const wrapper of this.discovery.getProviders({
        metadataKey: BuiltinConnector.KEY,
      })) {
        singleton(wrapper);
        const connector = wrapper.instance as InProcessConnector;
        const { connector: name } = await connector.describe();
        if (byName.has(name))
          throw new Error(`two built-in connectors are named "${name}"`);
        byName.set(name, connector);
      }
      // the plugins' connectors, marked by the sdk's @Connector
      for (const { wrapper } of discover(this.discovery).connectors) {
        singleton(wrapper);
        const connector = new SdkConnector(wrapper.instance);
        const { connector: name } = connector.describe();
        if (byName.has(name))
          throw new Error(`two built-in connectors are named "${name}"`);
        byName.set(name, connector);
      }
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
