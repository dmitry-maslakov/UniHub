import type { ConfigType } from '@nestjs/config';
import type {
  AccountLink,
  HandlesMessages,
  PollsPortal,
  ProcessesContent,
  PushesFromPortal,
  Topic,
  UnpacksContent,
} from '@app/plugin-sdk';
import { PortalId } from '@app/kernel';
import type { ExternalPortals } from '../src/plugins/application/external-portals.js';
import { PluginCatalog } from '../src/plugins/application/plugin-catalog.js';
import type { Found } from '../src/plugins/application/plugin-discovery.js';
import {
  aggregatorSpec,
  pollSpec,
  ProcessorSpec,
  pushSpec,
  UnpackerSpec,
} from '../src/plugins/domain/specs.js';
import {
  pluginsSettings,
  type pluginsConfig,
} from '../src/plugins/plugins.config.js';

// Plugins as discovery would find them, for the unit specs of plugins and
// of processing, which reads them through PluginCatalog.

// `links`: what the connector names in its decorator, which then lets only
// an instance that identifies accounts through; `instances`, that its portal
// is a site per school, which lets only one that says its settings' site
export const poll = (
  portal: string,
  instance: PollsPortal = { poll: async () => {} },
  links: AccountLink[] = [],
  instances = false,
  catalog = false,
) => ({
  spec: pollSpec({ portal, schedule: '0 0 1 1 *', links, instances, catalog }),
  instance,
});

export const push = (
  portal: string,
  instance: PushesFromPortal,
  links: AccountLink[] = [],
) => ({ spec: pushSpec({ portal, links }), instance });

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

// the catalog of these plugins once the app's modules are up; `external`
// are the portals with gRPC tokens
export function catalogOf(found: Partial<Found>, external: string[] = []) {
  const all = {
    polls: [],
    pushes: [],
    processors: [],
    unpackers: [],
    aggregators: [],
  };
  const tokens = { portals: () => external.map((p) => PortalId.parse(p)) };
  const catalog = new PluginCatalog(
    { find: () => ({ ...all, ...found }) },
    tokens as ExternalPortals,
  );
  catalog.onModuleInit();
  return catalog;
}

// the plugins' settings as the app reads them, these set
export const pluginSettings = (env: Record<string, string> = {}) =>
  pluginsSettings.parse(env) as ConfigType<typeof pluginsConfig>;
