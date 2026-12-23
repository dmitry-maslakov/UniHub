import { resolve } from 'node:path';
import { z } from 'zod';
import { settings } from '../platform/config/settings.js';

export const uploadsSettings = z
  .object({
    // where tus keeps an upload's bytes while they come (README, Uploads):
    // a folder the app writes to, kept across restarts so an upload goes on
    // from where it was cut
    UPLOADS_PATH: z.string().default('./data/uploads'),
    // an upload not finished this long after it began is cleaned away
    UPLOADS_EXPIRE_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .default(24),
    // uploads begun and not finished per user at once
    UPLOADS_MAX_UNFINISHED: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(20),
  })
  .transform((env) => ({
    location: resolve(env.UPLOADS_PATH),
    expireMs: env.UPLOADS_EXPIRE_HOURS * 3_600_000,
    maxUnfinished: env.UPLOADS_MAX_UNFINISHED,
  }));

export const uploadsConfig = settings('uploads', uploadsSettings);
