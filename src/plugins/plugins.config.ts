import { z } from 'zod';
import { PluginName } from '@app/kernel';
import { list, settings } from '../platform/config/settings.js';

export const pluginsSettings = z
  .object({
    // built-in plugins to turn on, by name: "office-text, canvas"
    PLUGINS: list.pipe(z.array(PluginName)),
  })
  .transform((env) => ({ enabled: env.PLUGINS }));

export const pluginsConfig = settings('plugins', pluginsSettings);
