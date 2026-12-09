import type { JsonObject } from '@bufbuild/protobuf';
import { z } from 'zod';
import { StoredText } from '@app/kernel';

// What the routes take, checked where the request comes in
// (ValidationModule): a bad one is a 400, never a call. zod's issues carry
// no input, and these name none either: answers hold secrets.

// answers of a whole form, the earlier steps' too, as the person gave them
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
      "the answers to the form's fields by their keys, the earlier steps' too; secret ones are never read back",
  });

const step = StoredText.max(256)
  .optional()
  .describe('the step answered, as its form named it; none for the first');

// a step of a connection's form, of one that is there already
export const configureAgainRequest = z.object({ step, answers });

// a step of a new connection's form, of the connector's kind
export const configureRequest = configureAgainRequest.extend({
  connector: name.describe('the connector, as GET /connectors names it'),
  kind: name.describe("one of the connector's kinds"),
});

// the same, for a group, by an admin
export const configureForGroupRequest = configureRequest.extend({
  group: StoredText.min(1).max(128).describe('the group it is for'),
});

// an operator's connector, reached over gRPC or HTTP
export const registerConnectorRequest = z.object({
  id: name.describe("the connector's name, the one it describes itself by"),
  transport: z.enum(['grpc', 'http']),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .nullable()
    .default(null)
    .describe('where the hub calls it; none for a connector that only pulls'),
});

export const connectorParam = { schema: name };
export const idParam = { schema: z.uuid() };
