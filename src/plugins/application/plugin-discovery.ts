import type {
  HandlesMessages,
  ProcessesContent,
  Topic,
  UnpacksContent,
} from '@app/plugin-sdk';
import type {
  AggregatorSpec,
  ProcessorSpec,
  UnpackerSpec,
} from '../domain/specs.js';

export interface Plugin<S, I> {
  spec: S;
  instance: I;
}

export interface Found {
  processors: Plugin<ProcessorSpec, ProcessesContent>[];
  unpackers: Plugin<UnpackerSpec, UnpacksContent>[];
  aggregators: Plugin<AggregatorSpec<Topic>, HandlesMessages>[];
}

// The plugins of the enabled modules, their specs checked. Asked once every
// provider exists.
export abstract class PluginDiscovery {
  abstract find(): Found;
}
