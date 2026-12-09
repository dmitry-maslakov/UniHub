import { parseManifest, type Manifest } from '@app/connector-kit';
import type { AggregatorOptions, HandlesMessages } from './aggregators.js';
import type { ConnectsSource, ManifestJson } from './connector.js';
import type { ContentUnpackerOptions, UnpacksContent } from './unpackers.js';
import {
  AggregatorMark,
  ConnectorMark,
  ContentProcessorMark,
  ContentUnpackerMark,
} from './host.js';
import type { Topic } from './messages.js';
import type {
  ContentProcessorOptions,
  ProcessesContent,
} from './processors.js';

// A plugin is an ordinary Nest module in this repo whose providers carry one
// of these decorators; it imports only this sdk, never the hub. Providers
// must be singletons. Names are unique, lower-case letters, digits and
// dashes. Connectors outside the repo implement the same Connector service
// with connector-kit and talk to the hub over gRPC or Connect.
//
// Each decorator only fits a class that implements its kind, so a connector
// without configure() or sync(), or an aggregator that doesn't handle every
// topic it listens to, doesn't compile.

type Class<T> = abstract new (...args: any[]) => T;

export interface ConnectorOptions {
  // the manifest in its JSON form, checked here: a bad one fails at import
  manifest: ManifestJson;
}

// What @Connector adds to the class: the manifest it was given
export interface Describes {
  describe(): Manifest;
}

export function Connector(options: ConnectorOptions) {
  const manifest = parseManifest(options.manifest);
  return <C extends Class<ConnectsSource>>(target: C) => {
    ConnectorMark({ manifest })(target);
    Object.defineProperty(target.prototype, 'describe', {
      value: () => manifest,
      configurable: true,
    });
  };
}

// the manifest of a connector marked @Connector
export function describe(connector: ConnectsSource): Manifest {
  const own = (connector as ConnectsSource & Partial<Describes>).describe;
  if (!own) throw new Error(`${connector.constructor.name} is no @Connector`);
  return own.call(connector);
}

export function ContentProcessor(options: ContentProcessorOptions) {
  return <C extends Class<ProcessesContent>>(target: C) => {
    ContentProcessorMark(options)(target);
  };
}

export function ContentUnpacker(options: ContentUnpackerOptions) {
  return <C extends Class<UnpacksContent>>(target: C) => {
    ContentUnpackerMark(options)(target);
  };
}

export function Aggregator<T extends Topic>(options: AggregatorOptions<T>) {
  return <C extends Class<HandlesMessages<T>>>(target: C) => {
    AggregatorMark(options)(target);
  };
}
