import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { discover, singleton, type Discovered } from '@app/plugin-sdk/host.js';
import { PluginDiscovery } from '../application/plugin-discovery.js';
import {
  aggregatorSpec,
  ProcessorSpec,
  UnpackerSpec,
} from '../domain/specs.js';

const found = <O, S, I>(plugins: Discovered<O, I>[], spec: (o: O) => S) =>
  plugins.map(({ options, wrapper }) => ({
    spec: spec(options),
    instance: singleton(wrapper),
  }));

// Plugins are Nest providers carrying the sdk's decorators; connectors are
// the runs module's.
@Injectable()
export class NestPluginDiscovery extends PluginDiscovery {
  constructor(private readonly discovery: DiscoveryService) {
    super();
  }

  find() {
    const { processors, unpackers, aggregators } = discover(this.discovery);
    return {
      processors: found(processors, (o) => ProcessorSpec.of(o)),
      unpackers: found(unpackers, (o) => UnpackerSpec.of(o)),
      aggregators: found(aggregators, aggregatorSpec),
    };
  }
}
