import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import {
  Connector,
  RobotsUnreadableError,
  SiteClient,
  SitePace,
  SourceDownError,
  type ConfigureAnswer,
  type ConfigureInput,
  type ConnectsSource,
  type Json,
  type RunContext,
} from '@app/plugin-sdk';
import {
  listOf,
  parseSection,
  sectionOf,
  websiteConfig,
} from './website.config.js';
import { Crawl } from './website.crawl.js';

// A public website as a catalog, a section of it to a connection: the
// section is a course, each page of it a post and the documents the pages
// link its files. The operator connects it for a group, through the site's
// sitemap, a request a second at most to the site whatever its sections,
// and as robots.txt says (README, Website).
@Connector({
  manifest: {
    connector: 'website',
    title: 'Website',
    description:
      'A public website read through its sitemap, with no account: a part of it as a course',
    kinds: [
      {
        id: 'section',
        title: 'A section of a website',
        description:
          'The pages of a site its sitemap lists, and the documents they link',
        multiple: true,
        owners: ['OWNER_KIND_GROUP'],
        fields: [
          {
            key: 'url',
            label: 'Site',
            description: 'https://faculty.example.edu',
            type: 'FIELD_TYPE_URL',
            required: true,
          },
          {
            key: 'name',
            label: 'Name',
            description: 'What the course is called',
            type: 'FIELD_TYPE_TEXT',
            required: true,
          },
          {
            key: 'sitemap',
            label: 'Sitemap',
            description: 'Its path on the site, /sitemap.xml',
            type: 'FIELD_TYPE_TEXT',
            required: true,
          },
          {
            key: 'include',
            label: 'Include',
            description: 'A regular expression a page’s pathname matches',
            type: 'FIELD_TYPE_TEXT',
          },
          {
            key: 'exclude',
            label: 'Exclude',
            description: 'A regular expression a page’s pathname doesn’t match',
            type: 'FIELD_TYPE_TEXT',
          },
          {
            key: 'content',
            label: 'Content',
            description:
              'The CSS selector of where the text of a page is (main)',
            type: 'FIELD_TYPE_TEXT',
          },
          {
            key: 'kind',
            label: 'Kind',
            description: 'What a page is called to the hub (page)',
            type: 'FIELD_TYPE_TEXT',
          },
          {
            key: 'files',
            label: 'Documents',
            description: 'Read the .pdf and .docx documents the pages link',
            type: 'FIELD_TYPE_BOOLEAN',
          },
          {
            key: 'skipFiles',
            label: 'Skip documents',
            description:
              'A regular expression a document’s pathname or link text matches, any case',
            type: 'FIELD_TYPE_TEXT',
          },
          {
            key: 'revisitDays',
            label: 'Read again after (days)',
            description:
              'Read a page again after this many days, and not as its sitemap’s lastmod says',
            type: 'FIELD_TYPE_NUMBER',
          },
        ],
      },
    ],
    initiator: 'RUN_INITIATOR_HUB',
    delivery: 'DELIVERY_PUSH',
    topType: 'course',
  },
})
@Injectable()
export class WebsiteConnector implements ConnectsSource {
  constructor(
    @Inject(websiteConfig.KEY)
    private readonly config: ConfigType<typeof websiteConfig>,
    // the hub's: one pace per site, whichever connection's run asks it
    private readonly pace: SitePace,
  ) {}

  async configure({ answers }: ConfigureInput): Promise<ConfigureAnswer> {
    const parsed = parseSection(answers);
    if (!parsed.success)
      return {
        error: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'settings'}: ${i.message}`)
          .join('; '),
      };
    const { url, name } = parsed.data;
    return {
      done: {
        settings: JSON.parse(JSON.stringify(parsed.data)) as Record<
          string,
          Json
        >,
        secrets: {},
        label: name,
        // a section once: the same site and list of pages are one connection
        // (two sections of a sitemap that differ in what they include or
        // exclude are two)
        identity: `${url}${listOf(parsed.data)}`,
      },
    };
  }

  async sync(run: RunContext) {
    const { userAgent, delayMs, maxRequests, maxMs } = this.config;
    const parsed = parseSection(run.connection.settings);
    if (!parsed.success)
      throw new Error(
        `the connection's settings: ${z.prettifyError(parsed.error)}`,
      );
    const section = sectionOf(parsed.data);
    const origin = section.url;
    const client = new SiteClient({
      origin,
      userAgent,
      delayMs,
      maxRequests,
      signal: run.signal,
      pace: this.pace,
    });
    // a site that can't say what it allows is left alone
    const robots = await client.robots().catch((error: unknown) => {
      if (error instanceof RobotsUnreadableError)
        throw new SourceDownError(error.message, { cause: error });
      throw error;
    });
    await new Crawl({
      run,
      client,
      section,
      origin,
      robots,
      deadline: Date.now() + maxMs,
    }).run();
  }
}
