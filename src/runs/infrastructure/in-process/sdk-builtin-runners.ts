import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { describe, type ConnectsSource } from '@app/plugin-sdk';
import { discover } from '@app/plugin-sdk/host.js';
import { BuiltinRunners } from '../../application/ports.js';

// The built-in connectors: the providers the sdk's @Connector marked, by
// the name each describes itself by. Asked once every provider exists.
@Injectable()
export class SdkBuiltinRunners extends BuiltinRunners {
  private found?: Map<string, ConnectsSource>;

  constructor(private readonly discovery: DiscoveryService) {
    super();
  }

  private byName() {
    if (this.found) return this.found;
    const found = new Map<string, ConnectsSource>();
    for (const { wrapper } of discover(this.discovery).connectors) {
      // a transient provider's instance is a placeholder whose
      // constructor never ran, a request-scoped one has one per request
      if (
        !wrapper.isDependencyTreeStatic() ||
        wrapper.isTransient ||
        !wrapper.instance
      )
        throw new Error(`connector ${wrapper.name} must be a singleton`);
      const { connector } = describe(wrapper.instance);
      if (found.has(connector))
        throw new Error(`two built-in connectors are named "${connector}"`);
      found.set(connector, wrapper.instance);
    }
    return (this.found = found);
  }

  names() {
    return [...this.byName().keys()];
  }

  find(name: string) {
    return this.byName().get(name) ?? null;
  }
}
