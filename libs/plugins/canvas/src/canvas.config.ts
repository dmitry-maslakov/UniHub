import { z } from 'zod';
import { Instance, settings } from '@app/plugin-sdk';

export const canvasSettings = z
  .object({
    // The sites a connection may be made with, a comma-separated list of
    // addresses: https://canvas.example.edu. The operator names them, so a
    // Canvas Instructure hosts (which takes no pasted token) is never one.
    CANVAS_SITES: z
      .string()
      .transform((list) =>
        list
          .split(',')
          .map((site) => site.trim())
          .filter(Boolean),
      )
      .pipe(z.array(Instance).min(1)),
    // Canvas refuses requests that come without one; the default names
    // neither the hub nor whoever runs it
    CANVAS_USER_AGENT: z.string().min(1).default('course-sync'),
  })
  .transform((env) => ({
    sites: env.CANVAS_SITES,
    userAgent: env.CANVAS_USER_AGENT,
  }));

// read once the plugin is on
export const canvasConfig = settings('canvas', canvasSettings);
