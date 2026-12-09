import type { TFunction } from 'i18next';
import { z } from 'zod';

// a group's name and the words its address is made of
export const groupSchema = (t: TFunction<'admin'>) =>
  z.object({
    name: z.string().trim().min(1, t('groups.form.name.required')).max(200),
    domains: z.string(),
  });

export const createGroupSchema = (t: TFunction<'admin'>) =>
  groupSchema(t).extend({
    slug: z
      .string()
      .min(1, t('groups.form.slug.invalid'))
      .max(64, t('groups.form.slug.invalid'))
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, t('groups.form.slug.invalid')),
  });
