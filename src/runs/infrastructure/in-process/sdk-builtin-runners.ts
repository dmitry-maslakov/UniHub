import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { ConnectsSource } from '@app/plugin-sdk';
import { connectorsByName } from '@app/plugin-sdk/host.js';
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
    return (this.found ??= connectorsByName(this.discovery));
  }

  names() {
    return [...this.byName().keys()];
  }

  find(name: string) {
    return this.byName().get(name) ?? null;
  }
}
