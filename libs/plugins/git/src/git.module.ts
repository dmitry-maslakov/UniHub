import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { gitConfig } from './git.config.js';
import { GitConnector } from './git.connector.js';
import { ForgeRepos } from './git.forges.js';
import { IsoGitRepos, Repos } from './git.repos.js';

@Module({
  imports: [ConfigModule.forFeature(gitConfig)],
  providers: [
    GitConnector,
    {
      // GitHub's and Codeberg's through their API, any other forge's cloned
      provide: Repos,
      inject: [gitConfig.KEY],
      useFactory: (config: ConfigType<typeof gitConfig>) =>
        new ForgeRepos(
          new IsoGitRepos({
            root: config.cachePath,
            userAgent: config.userAgent,
            maxRepoBytes: config.maxRepoBytes,
          }),
          {
            root: config.cachePath,
            userAgent: config.userAgent,
            maxFileBytes: config.maxFileBytes,
          },
        ),
    },
  ],
})
export class GitModule {}
