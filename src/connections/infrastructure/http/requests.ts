import type { JsonObject } from '@bufbuild/protobuf';
import { z } from 'zod';
import { StoredText } from '@app/kernel';

// What the routes take, checked where the request comes in
// (ValidationModule): a bad one is a 400, never a call. zod's issues carry
// no input, and these name none either: answers hold secrets.

// answers of a connection's form, as the person gave them
const MAX_ANSWERS_BYTES = 64 * 1024;

const name = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/, 'lowercase letters, digits, - and _');

const answers = z
  .record(
    z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
    z.union([StoredText.max(8192), z.number(), z.boolean(), z.null()]),
  )
  .refine((a) => Buffer.byteLength(JSON.stringify(a)) <= MAX_ANSWERS_BYTES, {
    message: 'answers are 64 KiB at most',
  })
  .default({})
  .transform((a) => a as JsonObject)
  .meta({
    writeOnly: true,
    description:
      "the answers to the kind's fields by their keys; secret ones are never read back",
  });

// the form of a connection that is there already
export const configureAgainRequest = z.object({ answers });

// a new connection's form, of the connector's kind
export const configureRequest = configureAgainRequest.extend({
  connector: name.describe('the connector, as GET /connectors names it'),
  kind: name.describe("one of the connector's kinds"),
});

export const idParam = { schema: z.uuid() };
