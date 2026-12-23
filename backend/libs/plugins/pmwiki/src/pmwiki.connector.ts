import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  Connector,
  SiteClient,
  SitePace,
  type ConfigureAnswer,
  type ConfigureInput,
  type ConnectsSource,
  type RunContext,
} from '@app/plugin-sdk';
import { wikiAddress } from './pmwiki.address.js';
import { pmwikiConfig } from './pmwiki.config.js';
import { Sync } from './pmwiki.sync.js';

// One PmWiki site as a connection of a group: each course its Teaching page
// lists is a course, its page a post and the files it links its files.
// Read with no account, a request a second at most to the host whatever its
// wikis, and as robots.txt says (README, PmWiki). People subscribe to the
// wikis they follow.
@Connector({
  manifest: {
    connector: 'pmwiki',
    title: 'PmWiki',
    description: 'The courses a PmWiki site lists, read with no account.',
    kinds: [
      {
        id: 'wiki',
        title: 'A PmWiki site',
        description:
          'Teachers’ and departments’ wikis, one connection for each.',
        fields: [
          {
            key: 'url',
            label: 'Wiki address',
            description:
              'Where its pages start: https://faculty.example.edu/ana/, or the script that serves it',
            type: 'FIELD_TYPE_URL',
            required: true,
          },
        ],
        multiple: true,
        owners: ['OWNER_KIND_GROUP'],
      },
    ],
    initiator: 'RUN_INITIATOR_HUB',
    delivery: 'DELIVERY_PUSH',
    topType: 'course',
  },
})
@Injectable()
export class PmwikiConnector implements ConnectsSource {
  constructor(
    @Inject(pmwikiConfig.KEY)
    private readonly config: ConfigType<typeof pmwikiConfig>,
    // the hub's: one pace per site, whichever connection's run asks it
    private readonly pace: SitePace,
  ) {}

  async configure({ answers }: ConfigureInput): Promise<ConfigureAnswer> {
    const wiki = wikiAddress.safeParse(answers.url);
    if (!wiki.success)
      return {
        error:
          'The wiki’s address is an https one with a domain name, no port, user, query or fragment',
      };
    const url = new URL(wiki.data);
    return {
      done: {
        settings: { url: wiki.data },
        secrets: {},
        label: url.host + url.pathname.replace(/\/$/, ''),
        // one connection per wiki
        identity: wiki.data,
      },
    };
  }

  async sync(run: RunContext) {
    const { userAgent, delayMs, maxRequests, revisitDays } = this.config;
    const wiki = wikiAddress.parse(run.connection.settings.url);
    const client = new SiteClient({
      origin: new URL(wiki).origin,
      userAgent,
      delayMs,
      maxRequests,
      signal: run.signal,
      pace: this.pace,
    });
    await new Sync({ wiki, revisitDays, maxRequests, run, client }).execute();
  }
}
