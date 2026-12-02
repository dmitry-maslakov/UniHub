import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  PollConnector,
  type ConnectorContext,
  type PollsPortal,
  type TakesRequests,
} from '@app/plugin-sdk';
import { requestOf } from './git.address.js';
import { gitConfig } from './git.config.js';
import { ForgeRepos } from './git.forges.js';
import { IsoGitRepos, type Repos } from './git.repos.js';
import { GitSync } from './git.sync.js';

// Public repositories users ask for by their address (README, Git
// repositories), each read for whoever asked for it alone (link mode
// requests): its default branch's files, folders as paths, and its README
// as a post. Clones go through the sdk's guarded agents, so no address
// reaches the hub's own network.
@PollConnector({ portal: 'git', schedule: '20 * * * *', links: ['requests'] })
@Injectable()
export class GitConnector implements PollsPortal, TakesRequests {
  private readonly logger = new Logger(GitConnector.name);
  private readonly repos: Repos;
  private pruned = 0;

  constructor(
    @Inject(gitConfig.KEY)
    private readonly config: ConfigType<typeof gitConfig>,
  ) {
    this.repos = new ForgeRepos(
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
    );
  }

  address(input: string) {
    return requestOf(input, this.config.hosts);
  }

  async poll({ account, ingest, signal }: ConnectorContext) {
    if (account.kind !== 'requester')
      throw new Error(
        'git is read by requests alone: PORTAL_LINKS git=requests',
      );
    await new GitSync({
      requested: account.requested,
      hosts: this.config.hosts,
      maxFileBytes: this.config.maxFileBytes,
      maxFiles: this.config.maxFiles,
      maxReadBytes: this.config.maxReadBytes,
      ingest,
      repos: this.repos,
      logger: this.logger,
      signal,
    }).run();
    // once an hour at most, whatever the number of accounts' runs
    if (Date.now() - this.pruned < 3_600_000) return;
    this.pruned = Date.now();
    await this.repos.prune(this.config.keepDays);
  }
}
