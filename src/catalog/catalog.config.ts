import { z } from 'zod';
import { settings } from '../platform/config/settings.js';

const GIB = 1024 * 1024 * 1024;

// what a personal connection may keep (connectors-v3.md, §5): items and
// bytes, someone else's code being on the hub's disk
export const catalogSettings = z
  .object({
    PERSONAL_MAX_ITEMS: z.coerce.number().int().positive().default(20_000),
    PERSONAL_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(2 * GIB),
  })
  .transform((env) => ({
    personalMaxItems: env.PERSONAL_MAX_ITEMS,
    personalMaxBytes: env.PERSONAL_MAX_BYTES,
  }));

export const catalogConfig = settings('catalog', catalogSettings);
