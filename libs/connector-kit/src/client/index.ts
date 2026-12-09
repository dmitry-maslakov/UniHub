import { create } from '@bufbuild/protobuf';
import {
  createClient,
  type Client,
  type Interceptor,
  type Transport,
} from '@connectrpc/connect';
import {
  createConnectTransport,
  createGrpcTransport,
} from '@connectrpc/connect-node';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { Hub } from '../gen/unihub/connector/v2/hub_pb.js';
import { PutBlobRequestSchema } from '../gen/unihub/connector/v2/hub_pb.js';

// How the hub is reached: gRPC over h2, Connect over h2 or over http1.
// http1 has no streams from the client, so a blob goes by an HTTP PUT there
export type HubProtocol = 'grpc' | 'connect' | 'connect-http1';

export interface HubClientOptions {
  baseUrl: string;
  protocol: HubProtocol;
  // the connector's key for Announce, NextRun, Connections and OpenRun, the
  // run's token for the rest
  token: string;
  fetch?: typeof fetch;
  // in place of the one the protocol makes (an in-process router, in specs)
  transport?: Transport;
}

const bearer =
  (token: string): Interceptor =>
  (next) =>
  (req) => {
    req.header.set('authorization', `Bearer ${token}`);
    return next(req);
  };

function transportOf(options: HubClientOptions): Transport {
  const common = {
    baseUrl: options.baseUrl,
    interceptors: [bearer(options.token)],
  };
  switch (options.protocol) {
    case 'grpc':
      return createGrpcTransport(common);
    case 'connect':
      return createConnectTransport({ ...common, httpVersion: '2' });
    case 'connect-http1':
      return createConnectTransport({ ...common, httpVersion: '1.1' });
  }
}

export type BlobData = Uint8Array | AsyncIterable<Uint8Array>;

export interface HubClient {
  rpc: Client<typeof Hub>;
  // Sends the bytes of a content and answers their sha256, over whichever
  // way the protocol has: a stream, or one PUT. An iterable is sent as it
  // comes and hashed on the way, so a large file is never held whole
  putBlob(contentId: string, data: BlobData): Promise<string>;
}

// the path the hub serves PUT on, relative to the base url, which carries
// the API's own path (/api/connector/v2)
export const blobPath = (contentId: string) =>
  `blobs/${encodeURIComponent(contentId)}`;

export const SHA256_HEADER = 'x-unihub-sha256';

const CHUNK = 256 * 1024;

// the chunks of the data, none over CHUNK, with the hash of all of them
// ready once they are read
async function* chunked(
  data: BlobData,
  hash: ReturnType<typeof createHash>,
): AsyncGenerator<Uint8Array> {
  const source = data instanceof Uint8Array ? [data] : data;
  for await (const piece of source) {
    for (let at = 0; at < piece.length; at += CHUNK) {
      const chunk = piece.subarray(at, at + CHUNK);
      hash.update(chunk);
      yield chunk;
    }
  }
}

export function createHubClient(options: HubClientOptions): HubClient {
  const rpc = createClient(Hub, options.transport ?? transportOf(options));
  const send = options.fetch ?? fetch;
  const base = options.baseUrl.endsWith('/')
    ? options.baseUrl
    : `${options.baseUrl}/`;
  return {
    rpc,
    async putBlob(contentId, data) {
      const hash = createHash('sha256');
      if (options.protocol === 'connect-http1') {
        const headers: Record<string, string> = {
          authorization: `Bearer ${options.token}`,
          'content-type': 'application/octet-stream',
        };
        // bytes in hand are hashed before they go; a stream's hash is only
        // known at its end, so the hub answers the one it computed
        const whole = data instanceof Uint8Array;
        if (whole) {
          headers[SHA256_HEADER] = createHash('sha256')
            .update(data)
            .digest('hex');
        }
        const res = await send(new URL(blobPath(contentId), base), {
          method: 'PUT',
          headers,
          body: (whole
            ? data
            : Readable.toWeb(Readable.from(chunked(data, hash)))) as BodyInit,
          // a stream body is only sent with it
          ...(whole ? {} : { duplex: 'half' }),
        });
        const answer = await res.text();
        if (!res.ok) {
          throw new Error(`putBlob ${contentId}: ${res.status} ${answer}`);
        }
        const sha256 = whole ? headers[SHA256_HEADER] : hash.digest('hex');
        if (answer.trim() && answer.trim() !== sha256) {
          throw new Error(
            `putBlob ${contentId}: the hub has ${answer.trim()}, sent ${sha256}`,
          );
        }
        return sha256;
      }
      async function* parts() {
        yield create(PutBlobRequestSchema, {
          part: { case: 'contentId', value: contentId },
        });
        for await (const chunk of chunked(data, hash)) {
          yield create(PutBlobRequestSchema, {
            part: { case: 'data', value: chunk },
          });
        }
        yield create(PutBlobRequestSchema, {
          part: { case: 'sha256', value: hash.digest('hex') },
        });
      }
      const answer = await rpc.putBlob(parts());
      return answer.sha256;
    },
  };
}
