import { z } from 'zod';
import { settings } from '../platform/config/settings.js';

const whole = (min: number, max: number) =>
  z.coerce.number().int().min(min).max(max);

export const runsSettings = z
  .object({
    // the hub's runs of a connection, each this often at an offset its id
    // gives (connectors whose manifest has the hub start them)
    RUN_EVERY_MINUTES: whole(5, 7 * 24 * 60).default(60),
    // an external connector's run is lost once it has called the hub for
    // none of this long: it waits to be taken again
    RUN_LEASE_SECONDS: whole(30, 24 * 60 * 60).default(600),
    // how many times a run is taken before its lease running out fails it
    RUN_MAX_ATTEMPTS: whole(1, 20).default(3),
    // built-in connectors' runs at once in one worker process, for each
    // connector; and push runs handed out at once for each connector
    RUN_CONCURRENCY: whole(1, 64).default(4),
    // a built-in connector's run going longer is stopped; the next one goes
    // on from the state it saved
    RUN_TIMEOUT_MINUTES: whole(1, 24 * 60).default(60),
    // how long NextRun waits for a run: under a proxy's timeout (Cloudflare
    // gives 100 s)
    RUN_LONG_POLL_SECONDS: whole(1, 90).default(50),
    // how long a user's write to their own connection (an upload) waits
    // for the run going there to end: their writes go one at a time
    RUN_USER_WAIT_SECONDS: whole(0, 600).default(30),
  })
  .transform((env) => ({
    everyMs: env.RUN_EVERY_MINUTES * 60_000,
    leaseMs: env.RUN_LEASE_SECONDS * 1_000,
    maxAttempts: env.RUN_MAX_ATTEMPTS,
    concurrency: env.RUN_CONCURRENCY,
    timeoutMs: env.RUN_TIMEOUT_MINUTES * 60_000,
    longPollMs: env.RUN_LONG_POLL_SECONDS * 1_000,
    userWaitMs: env.RUN_USER_WAIT_SECONDS * 1_000,
  }));

export const runsConfig = settings('runs', runsSettings);
export type RunsConfig = z.output<typeof runsSettings>;
