import { z } from 'zod';
import { settings } from '@app/plugin-sdk';
import { Site } from './site.js';

const unset = (v: unknown) => (v === '' ? undefined : v);

export const canvasSettings = z
  .object({
    // The sites a connection may be made with, a comma-separated list of
    // addresses: https://canvas.example.edu. Not set, any Canvas it can
    // reach (not one Instructure hosts).
    CANVAS_SITES: z.preprocess(
      unset,
      z
        .string()
        .transform((list) =>
          list
            .split(',')
            .map((site) => site.trim())
            .filter(Boolean),
        )
        .pipe(z.array(Site).min(1))
        .optional(),
    ),
    // Canvas refuses requests that come without one; the default names
    // neither the hub nor whoever runs it
    CANVAS_USER_AGENT: z.string().min(1).default('course-sync'),
  })
  .transform((env) => ({
    sites: env.CANVAS_SITES ?? null,
    userAgent: env.CANVAS_USER_AGENT,
  }));

// read once the plugin is on
export const canvasConfig = settings('canvas', canvasSettings);
