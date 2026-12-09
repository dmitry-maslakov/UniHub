import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ConnectConnectorClient } from './connector-client.js';
import { transportConfig } from './transport.config.js';

// The hub's calls of a connector (Describe, Configure, Sync), as connections
// uses them: a module of its own, so connections doesn't load the servers
@Module({
  imports: [ConfigModule.forFeature(transportConfig)],
  providers: [ConnectConnectorClient],
  exports: [ConnectConnectorClient],
})
export class ConnectorClientModule {}
