import type { ConfigType } from '@nestjs/config';
import type {
  HandlesMessages,
  ProcessesContent,
  Topic,
  UnpacksContent,
} from '@app/plugin-sdk';
import { PluginCatalog } from '../src/plugins/application/plugin-catalog.js';
import type { Found } from '../src/plugins/application/plugin-discovery.js';
import {
  aggregatorSpec,
  ProcessorSpec,
  UnpackerSpec,
} from '../src/plugins/domain/specs.js';
import {
  pluginsSettings,
  type pluginsConfig,
} from '../src/plugins/plugins.config.js';

// Plugins as discovery would find them, for the unit specs of plugins and
// of processing, which reads them through PluginCatalog.

export const processor = (
  name: string,
  accepts: string[],
  instance: ProcessesContent = { process: async () => ({ parts: [] }) },
  version = 1,
  heavy?: { timeoutMinutes: number },
) => ({
  spec: ProcessorSpec.of({ name, version, accepts, heavy }),
  instance,
});

export const unpacker = (
  name: string,
  accepts: string[],
  instance: UnpacksContent = { unpack: async function* () {} },
  version = 1,
) => ({ spec: UnpackerSpec.of({ name, version, accepts }), instance });

export const aggregator = (
  name: string,
  topics: Topic[],
  instance: HandlesMessages = { handle: async () => {} },
) => ({ spec: aggregatorSpec({ name, topics }), instance });

// the catalog of these plugins once the app's modules are up
export function catalogOf(found: Partial<Found>) {
  const all = { processors: [], unpackers: [], aggregators: [] };
  const catalog = new PluginCatalog({ find: () => ({ ...all, ...found }) });
  catalog.onModuleInit();
  return catalog;
}

// the plugins' settings as the app reads them, these set
export const pluginSettings = (env: Record<string, string> = {}) =>
  pluginsSettings.parse(env) as ConfigType<typeof pluginsConfig>;
