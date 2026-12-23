import { z } from 'zod';
import { settings } from '@app/plugin-sdk';

const unset = (v: unknown) => (v === '' ? undefined : v);
const positive = (fallback: number) =>
  z.preprocess(unset, z.coerce.number().int().positive().default(fallback));

// a forge's host name, lower-case: a DNS name of two labels or more
const Host = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/, 'a host name');

export const gitSettings = z
  .object({
    // the forges whose public repositories users may ask for, comma or
    // space apart: each a host of github.com's, gitlab.com's or
    // codeberg.org's kind (README, Git repositories)
    GIT_HOSTS: z
      .preprocess(
        unset,
        z.string().default('github.com,gitlab.com,codeberg.org'),
      )
      .transform((list) => list.split(/[\s,]+/).filter(Boolean))
      .pipe(z.array(Host).min(1)),
    // where clones are kept, one per repository and commit, shared by the
    // accounts' runs
    GIT_CACHE_PATH: z.preprocess(unset, z.string().default('./data/git')),
    // a clone not used for this many days goes
    GIT_KEEP_DAYS: positive(7),
    // a file past this is left out
    GIT_MAX_FILE_MB: positive(10),
    // files past this many in a repository are left out, by path
    GIT_MAX_FILES: positive(2000),
    // past this much in all, a repository's files are left out, by path
    GIT_MAX_READ_MB: positive(1024),
    // a clone (GitLab and others, not read through their API) that would
    // be more is given up; past 200 the process that reads one gets 4 MB of
    // memory more for each (README, Deploy)
    GIT_MAX_REPO_MB: positive(200),
    // names neither the hub nor whoever runs it
    GIT_USER_AGENT: z.string().min(1).default('course-sync'),
  })
  .transform((env) => ({
    hosts: env.GIT_HOSTS,
    cachePath: env.GIT_CACHE_PATH,
    keepDays: env.GIT_KEEP_DAYS,
    maxFileBytes: env.GIT_MAX_FILE_MB * 1024 * 1024,
    maxFiles: env.GIT_MAX_FILES,
    maxReadBytes: env.GIT_MAX_READ_MB * 1024 * 1024,
    maxRepoBytes: env.GIT_MAX_REPO_MB * 1024 * 1024,
    userAgent: env.GIT_USER_AGENT,
  }));
export type GitSettings = z.output<typeof gitSettings>;

// read once the plugin is on
export const gitConfig = settings('git', gitSettings);
