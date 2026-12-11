import { load } from 'cheerio';
import { z } from 'zod';
import { settings, stableHash } from '@app/plugin-sdk';

const unset = (v: unknown) => (v === '' ? undefined : v);

// What the operator sets for every section: how the hub's requests to sites
// are made. The sections themselves are connections (website.connector.ts).
export const websiteSettings = z
  .object({
    // names neither the hub nor whoever runs it
    WEBSITE_USER_AGENT: z.string().min(1).default('course-sync'),
    // between any two requests to a site, whichever section's run makes
    // them (the hub's SitePace)
    WEBSITE_DELAY_MS: z.preprocess(
      unset,
      z.coerce.number().int().min(0).default(1000),
    ),
    // per run; the next one goes on from what this left
    WEBSITE_MAX_REQUESTS: z.preprocess(
      unset,
      z.coerce.number().int().positive().default(900),
    ),
    // per run: past it the run ends partial with its state saved, before the
    // hub's own limit (RUN_TIMEOUT_MINUTES, 60) stops it and loses the state
    WEBSITE_MAX_MINUTES: z.preprocess(
      unset,
      z.coerce.number().int().min(1).max(1440).default(45),
    ),
  })
  .transform((env) => ({
    userAgent: env.WEBSITE_USER_AGENT,
    delayMs: env.WEBSITE_DELAY_MS,
    maxRequests: env.WEBSITE_MAX_REQUESTS,
    maxMs: env.WEBSITE_MAX_MINUTES * 60_000,
  }));

// read once the plugin is on
export const websiteConfig = settings('website', websiteSettings);
export type WebsiteConfig = z.output<typeof websiteSettings>;

// A site's origin: https and a DNS name in lower case, with no port (443),
// path or userinfo, and never an IP literal. The address of any page of it
// gives it, its scheme left out too: 'Faculty.Example.edu/courses' is
// 'https://faculty.example.edu'.
const site = z
  .string()
  .trim()
  .transform((value) =>
    /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`,
  )
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain }))
  .transform((value, ctx) => {
    const url = new URL(value);
    if (url.port || url.username || url.password) {
      ctx.addIssue({
        code: 'custom',
        message: 'an https address with no port and no user in it',
        input: value,
      });
      return z.NEVER;
    }
    return url.origin;
  });

const source = (flags = '') =>
  z
    .string()
    .min(1)
    .refine((pattern) => {
      try {
        new RegExp(pattern, flags);
        return true;
      } catch {
        return false;
      }
    }, 'not a regular expression');

const selector = z
  .string()
  .min(1)
  .refine((css) => {
    try {
      load('<p></p>')(css);
      return true;
    } catch {
      return false;
    }
  }, 'not a CSS selector');

// A form leaves a field it was not given empty
const given = (answers: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(answers).filter(([, v]) => v !== '' && v != null),
  );

// One part of a site, a connection's settings: a course of the catalog
// whoever the connection's group is reads
const sectionSettings = z.strictObject({
  // the site: https://faculty.example.edu (any page of it names it)
  url: site,
  // what the course is called
  name: z.string().trim().min(1).max(200),
  // a path on the site: /sitemap.xml (a second / or a \ would name another site)
  sitemap: z
    .string()
    .regex(/^\/(?![/\\])\S*$/, 'a path starting with a single /'),
  // both test a page's pathname
  include: source().optional(),
  exclude: source().optional(),
  // where on the page its text is
  content: selector.default('main'),
  // what a page is, to the hub
  kind: z.string().min(1).max(64).default('page'),
  // read the .pdf and .docx documents the pages link, as files
  files: z.boolean().default(false),
  // tests a document's pathname and its link text
  skipFiles: source('i').optional(),
  // read a page again after this many days, whatever its sitemap says
  revisitDays: z.coerce.number().int().positive().optional(),
});

// What defines a section's list of pages: its sitemap and, when it has
// them, what it includes and excludes of it, so that sections of one sitemap
// told apart by their patterns are sections of their own. It names the
// connection and the course.
export const listOf = ({
  sitemap,
  include,
  exclude,
}: Pick<SectionSettings, 'sitemap' | 'include' | 'exclude'>) =>
  include || exclude
    ? `${sitemap}?${stableHash({ include: include ?? null, exclude: exclude ?? null }).slice(0, 16)}`
    : sitemap;

// the settings a connection keeps, checked
export const parseSection = (answers: Record<string, unknown>) =>
  sectionSettings.safeParse(given(answers));
export type SectionSettings = z.output<typeof sectionSettings>;

// the section as a crawl reads it: its patterns compiled
export interface Section extends Omit<
  SectionSettings,
  'include' | 'exclude' | 'skipFiles'
> {
  // listOf(): what the section's list is, for its key
  list: string;
  include?: RegExp;
  exclude?: RegExp;
  skipFiles?: RegExp;
}

export const sectionOf = (settings: SectionSettings): Section => {
  const { include, exclude, skipFiles, ...rest } = settings;
  return {
    ...rest,
    list: listOf(settings),
    ...(include && { include: new RegExp(include) }),
    ...(exclude && { exclude: new RegExp(exclude) }),
    ...(skipFiles && { skipFiles: new RegExp(skipFiles, 'i') }),
  };
};
