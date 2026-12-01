import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { gitConfig } from './git.config.js';
import { GitConnector } from './git.connector.js';

@Module({
  imports: [ConfigModule.forFeature(gitConfig)],
  providers: [GitConnector],
})
export class GitModule {}
