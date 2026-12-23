import { Global, Module } from '@nestjs/common';
import { HubReader, SitePace } from '@app/plugin-sdk';
import { CatalogModule } from '../../../catalog/contracts.js';
import { StorageModule } from '../../../storage/contracts.js';
import { CoreHubReader } from './core-hub-reader.js';
import { RedisSitePace } from './redis-site-pace.js';

// What the hub gives plugins: reading what it has, and the pace of the
// requests to a site across all runs. Global because plugins inject them
// and can't import hub modules
@Global()
@Module({
  imports: [CatalogModule, StorageModule],
  providers: [
    { provide: HubReader, useClass: CoreHubReader },
    { provide: SitePace, useClass: RedisSitePace },
  ],
  exports: [HubReader, SitePace],
})
export class PluginSdkModule {}
