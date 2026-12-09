import { z } from 'zod';
import { blank, settings } from '../../../platform/config/settings.js';

const MIB = 1024 * 1024;

// How connectors reach the hub (connectors-v3.md, §8): the address of the
// gRPC server (gRPC, gRPC-web and Connect over h2c), the size of a message,
// how many calls a key or a run may make a minute, and how long the hub
// waits for a connector it calls
export const transportSettings = z
  .object({
    // "host:port", none to leave the server off; without TLS, so on a
    // private network or behind a TLS proxy. Connect over HTTP is the API's
    // own, at /api/connector/v2
    GRPC_URL: blank(z.string().regex(/^[^\s:]+:\d{1,5}$/, 'host:port')),
    CONNECTOR_MAX_MESSAGE_MB: z.coerce.number().int().positive().default(16),
    CONNECTOR_CALLS_PER_MINUTE: z.coerce
      .number()
      .int()
      .positive()
      .default(6000),
    CONNECTOR_CALL_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(30),
  })
  .transform((env) => {
    const [host, port] = env.GRPC_URL?.split(':') ?? [];
    return {
      grpc: env.GRPC_URL ? { host, port: Number(port) } : null,
      maxMessageBytes: env.CONNECTOR_MAX_MESSAGE_MB * MIB,
      callsPerMinute: env.CONNECTOR_CALLS_PER_MINUTE,
      callTimeoutMs: env.CONNECTOR_CALL_TIMEOUT_SECONDS * 1000,
    };
  });

export const transportConfig = settings(
  'connector-transport',
  transportSettings,
);
