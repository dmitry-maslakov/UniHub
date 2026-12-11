import { z } from 'zod';
import { settings } from '@app/plugin-sdk';

const unset = (v: unknown) => (v === '' ? undefined : v);

// How the connector reads any wiki. The wikis themselves are connections
// (their `url`), not settings.
export const pmwikiSettings = z
  .object({
    // names neither the hub nor whoever runs it
    PMWIKI_USER_AGENT: z.string().min(1).default('course-sync'),
    // between any two requests to a site, whichever wiki's run makes them
    // (the hub's SitePace)
    PMWIKI_DELAY_MS: z.preprocess(
      unset,
      z.coerce.number().int().min(0).default(1000),
    ),
    // per run and wiki; the next run goes on from what this left
    PMWIKI_MAX_REQUESTS: z.preprocess(
      unset,
      z.coerce.number().int().positive().default(900),
    ),
    // a course is read again after this many days, its page changed or not,
    // so a file replaced under its name is seen
    PMWIKI_REVISIT_DAYS: z.preprocess(
      unset,
      z.coerce.number().int().positive().default(7),
    ),
  })
  .transform((env) => ({
    userAgent: env.PMWIKI_USER_AGENT,
    delayMs: env.PMWIKI_DELAY_MS,
    maxRequests: env.PMWIKI_MAX_REQUESTS,
    revisitDays: env.PMWIKI_REVISIT_DAYS,
  }));

// read once the plugin is on
export const pmwikiConfig = settings('pmwiki', pmwikiSettings);
