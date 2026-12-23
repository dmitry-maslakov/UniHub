import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  Connector,
  type ConfigureAnswer,
  type ConfigureInput,
  type ConnectsSource,
  type RunContext,
} from '@app/plugin-sdk';
import {
  addressOf,
  keyOf,
  RepoAddressError,
  repoOf,
  textOf,
  type Repo,
} from './git.address.js';
import { gitConfig } from './git.config.js';
import { Repos } from './git.repos.js';
import { GitSync } from './git.sync.js';

// Public repositories people add by their address (README, Git
// repositories): one connection a repository, owned by whoever added it or
// by a group, its default branch's files read as a set (plan step 14).
// Clones and the forges' APIs go through the sdk's guarded agents, so no
// address reaches the hub's own network.
@Connector({
  manifest: {
    connector: 'git',
    title: 'Git repositories',
    description: 'Public repositories on the forges this hub reads',
    kinds: [
      {
        id: 'repo',
        title: 'A public repository',
        fields: [
          {
            key: 'url',
            label: 'Address',
            description: 'https://<forge>/<owner>/<name>, or any page of it',
            type: 'FIELD_TYPE_URL',
            required: true,
          },
        ],
        multiple: true,
        owners: ['OWNER_KIND_USER', 'OWNER_KIND_GROUP'],
      },
    ],
    initiator: 'RUN_INITIATOR_HUB',
    delivery: 'DELIVERY_PUSH',
    topType: 'repo',
  },
})
@Injectable()
export class GitConnector implements ConnectsSource {
  private readonly logger = new Logger(GitConnector.name);
  private pruned = 0;

  constructor(
    @Inject(gitConfig.KEY)
    private readonly config: ConfigType<typeof gitConfig>,
    private readonly repos: Repos,
  ) {}

  // The address, as the repository's own: the forge is asked where its
  // branch is, so one that isn't there or isn't public is refused now
  async configure(
    input: ConfigureInput,
    signal: AbortSignal,
  ): Promise<ConfigureAnswer> {
    let repo: Repo;
    try {
      repo = repoOf(textOf(input.answers.url), this.config.hosts);
    } catch (error) {
      if (!(error instanceof RepoAddressError)) throw error;
      return { error: `The address should be ${error.message}.` };
    }
    try {
      await this.repos.head(repo, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return {
        error: `${addressOf(repo)} did not answer as a public repository.`,
      };
    }
    return {
      done: {
        settings: { url: addressOf(repo) },
        secrets: {},
        label: repo.path,
        identity: keyOf(repo),
      },
    };
  }

  async sync(run: RunContext) {
    await new GitSync({
      hosts: this.config.hosts,
      maxFileBytes: this.config.maxFileBytes,
      maxFiles: this.config.maxFiles,
      maxReadBytes: this.config.maxReadBytes,
      repos: this.repos,
      logger: this.logger,
    }).run(run);
    // once an hour at most, whatever the number of connections' runs
    if (Date.now() - this.pruned < 3_600_000) return;
    this.pruned = Date.now();
    await this.repos.prune(this.config.keepDays);
  }
}
