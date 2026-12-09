import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { roleConfig } from '../platform/role/role.config.js';
import { ConfiguredInstanceHandler } from './application/configured-instance.handler.js';
import {
  ExternalPortals,
  NoExternalPortals,
} from './application/external-portals.js';
import { PluginCatalog } from './application/plugin-catalog.js';
import { PluginDiscovery } from './application/plugin-discovery.js';
import { NestPluginDiscovery } from './infrastructure/nest-plugin-discovery.js';
import { HubReaderModule } from './infrastructure/sdk/hub-reader.module.js';
import { pluginsConfig } from './plugins.config.js';

// Finds the enabled plugins; processing runs them through PluginCatalog.
// Running connectors went with the v1 ingest they wrote to: the runs
// module takes it over (connectors-v3 plan, step 6).
@Module({
  imports: [
    ConfigModule.forFeature(pluginsConfig),
    ConfigModule.forFeature(roleConfig),
    DiscoveryModule,
    HubReaderModule,
  ],
  providers: [
    PluginCatalog,
    { provide: ExternalPortals, useClass: NoExternalPortals },
    { provide: PluginDiscovery, useClass: NestPluginDiscovery },
    ConfiguredInstanceHandler,
  ],
  exports: [PluginCatalog],
})
export class PluginsModule {}
