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
    // the hourly cleaning (lifecycle.ts) is off until it's turned on: the
    // first days after the switch it would delete what a mistake in the
    // links would have lost, so it waits for them to be checked
    GC_ENABLED: z.enum(['true', 'false']).default('false'),
    // a link no full list has confirmed for this long is closed
    INSURANCE_DAYS: z.coerce.number().int().positive().default(30),
    // what nothing names is kept this long yet (bytes a run is about to
    // name, a connection that reports again)
    GC_GRACE_HOURS: z.coerce.number().int().positive().default(24),
  })
  .transform((env) => ({
    personalMaxItems: env.PERSONAL_MAX_ITEMS,
    personalMaxBytes: env.PERSONAL_MAX_BYTES,
    gcEnabled: env.GC_ENABLED === 'true',
    insuranceDays: env.INSURANCE_DAYS,
    gcGraceHours: env.GC_GRACE_HOURS,
  }));

export const catalogConfig = settings('catalog', catalogSettings);
