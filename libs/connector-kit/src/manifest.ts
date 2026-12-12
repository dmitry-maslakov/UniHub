import { fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { z } from 'zod';
import {
  ManifestSchema,
  type Manifest,
} from './gen/unihub/connector/v2/types_pb.js';

// A manifest in its JSON form (the proto's own: camelCase names, enums by
// name), which a connector may keep in a file. `parseManifest` checks it and
// hands back the message.

const id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase letters, digits, - and _');

export const fieldSchema = z
  .strictObject({
    key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
    label: z.string().min(1),
    description: z.string().optional(),
    type: z.enum([
      'FIELD_TYPE_TEXT',
      'FIELD_TYPE_URL',
      'FIELD_TYPE_NUMBER',
      'FIELD_TYPE_BOOLEAN',
      'FIELD_TYPE_SELECT',
    ]),
    secret: z.boolean().optional(),
    required: z.boolean().optional(),
    options: z
      .array(
        z.strictObject({ value: z.string().min(1), label: z.string().min(1) }),
      )
      .optional(),
  })
  .superRefine((f, ctx) => {
    const select = f.type === 'FIELD_TYPE_SELECT';
    if (select && !f.options?.length) {
      ctx.addIssue({ code: 'custom', message: 'a select names its options' });
    }
    if (!select && f.options?.length) {
      ctx.addIssue({ code: 'custom', message: 'only a select has options' });
    }
    if (f.secret && f.type === 'FIELD_TYPE_BOOLEAN') {
      ctx.addIssue({ code: 'custom', message: 'a flag is no secret' });
    }
  });

const unique =
  (what: string) =>
  (items: { key?: string; id?: string }[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    for (const item of items) {
      const name = (item.key ?? item.id)!;
      if (seen.has(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `${what} ${name} is named twice`,
        });
      }
      seen.add(name);
    }
  };

const kind = z.strictObject({
  id,
  title: z.string().min(1),
  description: z.string().optional(),
  fields: z.array(fieldSchema).superRefine(unique('field')).optional(),
  multiple: z.boolean().optional(),
  owners: z.array(z.enum(['OWNER_KIND_USER', 'OWNER_KIND_GROUP'])).optional(),
  // reserved: the hub configures in one step, so a stepped connector would
  // lose its later answers
  stepped: z
    .boolean()
    .optional()
    .refine((s) => !s, 'stepped Configure is not supported: one step only'),
});

export const manifestSchema = z
  .strictObject({
    connector: id,
    title: z.string().min(1),
    description: z.string().optional(),
    kinds: z.array(kind).min(1).superRefine(unique('kind')),
    initiator: z.enum(['RUN_INITIATOR_HUB', 'RUN_INITIATOR_CONNECTOR']),
    delivery: z.enum(['DELIVERY_PUSH', 'DELIVERY_PULL']),
    topType: z.string().min(1),
  })
  // the connector decides when to go only by asking the hub for a run
  .refine(
    (m) =>
      !(
        m.initiator === 'RUN_INITIATOR_CONNECTOR' &&
        m.delivery === 'DELIVERY_PUSH'
      ),
    {
      message:
        'a connector that decides when to go pulls: the hub has no call to make',
      path: ['delivery'],
    },
  );

export class ManifestError extends Error {
  constructor(readonly issues: string[]) {
    super(`invalid manifest: ${issues.join('; ')}`);
  }
}

const issuesOf = (error: z.ZodError) =>
  error.issues.map((i) => `${i.path.join('.') || '(manifest)'}: ${i.message}`);

// The manifest a connector's JSON says, or a ManifestError naming what's wrong
export function parseManifest(json: unknown): Manifest {
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) throw new ManifestError(issuesOf(parsed.error));
  return fromJson(ManifestSchema, parsed.data as JsonValue);
}

// The same check of a manifest that arrived as a message (Describe, Announce)
export const validateManifest = (manifest: Manifest): Manifest =>
  parseManifest(toJson(ManifestSchema, manifest));
