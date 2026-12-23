import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { PluginCatalog } from './application/plugin-catalog.js';
import { PluginDiscovery } from './application/plugin-discovery.js';
import { NestPluginDiscovery } from './infrastructure/nest-plugin-discovery.js';
import { PluginSdkModule } from './infrastructure/sdk/plugin-sdk.module.js';
import { pluginsConfig } from './plugins.config.js';

// Finds the enabled processors, unpackers and aggregators; processing runs
// them through PluginCatalog. Connectors are the runs module's: it finds
// them by the sdk's @Connector and runs them in process.
@Module({
  imports: [
    ConfigModule.forFeature(pluginsConfig),
    DiscoveryModule,
    PluginSdkModule,
  ],
  providers: [
    PluginCatalog,
    { provide: PluginDiscovery, useClass: NestPluginDiscovery },
  ],
  exports: [PluginCatalog],
})
export class PluginsModule {}
