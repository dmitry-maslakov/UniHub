import { DiscoveryService, type DiscoverableDecorator } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import type { AggregatorOptions, HandlesMessages } from './aggregators.js';
import type { Manifest } from '@app/connector-kit';
import type { ConnectsSource } from './connector.js';
import { describe } from './decorators.js';
import type {
  ContentProcessorOptions,
  ProcessesContent,
} from './processors.js';
import type { ContentUnpackerOptions, UnpacksContent } from './unpackers.js';

// The hub's side of the decorators: the marks it finds plugins by. Not
// exported from index.ts; plugins never need it, and a lint rule keeps them
// out of it.

// what @Connector leaves on a class: its manifest, checked
export interface ConnectorMarkOptions {
  manifest: Manifest;
}

export const ConnectorMark =
  DiscoveryService.createDecorator<ConnectorMarkOptions>();
export const ContentProcessorMark =
  DiscoveryService.createDecorator<ContentProcessorOptions>();
export const ContentUnpackerMark =
  DiscoveryService.createDecorator<ContentUnpackerOptions>();
export const AggregatorMark =
  DiscoveryService.createDecorator<AggregatorOptions>();

export interface Discovered<O, I> {
  options: O;
  // Nest's provider, for the hub to check it is one instance
  wrapper: InstanceWrapper<I>;
}

// Every provider a plugin decorator marked, with what the decorator said.
// Each decorator only fits classes of its kind, so the mark a provider was
// found by says what its instance is.
export function discover(discovery: DiscoveryService) {
  const find = <O, I>(mark: DiscoverableDecorator<O>): Discovered<O, I>[] =>
    discovery.getProviders({ metadataKey: mark.KEY }).map((wrapper) => ({
      // found by this mark, so it has its metadata
      options: discovery.getMetadataByDecorator(mark, wrapper)!,
      wrapper,
    }));
  return {
    connectors: find<ConnectorMarkOptions, ConnectsSource>(ConnectorMark),
    processors: find<ContentProcessorOptions, ProcessesContent>(
      ContentProcessorMark,
    ),
    unpackers: find<ContentUnpackerOptions, UnpacksContent>(
      ContentUnpackerMark,
    ),
    aggregators: find<AggregatorOptions, HandlesMessages>(AggregatorMark),
  };
}

// The one instance a provider has: a transient one's is a placeholder whose
// constructor never ran, a request-scoped one has one per request
export function singleton<I>(wrapper: InstanceWrapper<I>): I {
  if (
    !wrapper.isDependencyTreeStatic() ||
    wrapper.isTransient ||
    !wrapper.instance
  )
    throw new Error(`plugin ${wrapper.name} must be a singleton`);
  return wrapper.instance;
}

// The connectors @Connector marked, by the name each describes itself by.
// Two of one name keep the app from starting
export function connectorsByName(
  discovery: DiscoveryService,
): Map<string, ConnectsSource> {
  const found = new Map<string, ConnectsSource>();
  for (const { wrapper } of discover(discovery).connectors) {
    const connector = singleton(wrapper);
    const { connector: name } = describe(connector);
    if (found.has(name))
      throw new Error(`two built-in connectors are named "${name}"`);
    found.set(name, connector);
  }
  return found;
}
