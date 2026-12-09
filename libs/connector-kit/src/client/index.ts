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

export interface HubClient {
  rpc: Client<typeof Hub>;
  // Sends the bytes of a content and answers their sha256, over whichever
  // way the protocol has: a stream, or one PUT
  putBlob(contentId: string, data: Uint8Array): Promise<string>;
}

// the path the hub serves PUT on, under the base url (src/runs transport)
export const blobPath = (contentId: string) =>
  `/blob/${encodeURIComponent(contentId)}`;

const CHUNK = 256 * 1024;

export function createHubClient(options: HubClientOptions): HubClient {
  const rpc = createClient(Hub, options.transport ?? transportOf(options));
  const send = options.fetch ?? fetch;
  return {
    rpc,
    async putBlob(contentId, data) {
      const sha256 = createHash('sha256').update(data).digest('hex');
      if (options.protocol === 'connect-http1') {
        const res = await send(new URL(blobPath(contentId), options.baseUrl), {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${options.token}`,
            'content-type': 'application/octet-stream',
            'x-content-sha256': sha256,
          },
          body: data as BodyInit,
        });
        if (!res.ok) {
          throw new Error(
            `putBlob ${contentId}: ${res.status} ${await res.text()}`,
          );
        }
        return sha256;
      }
      async function* parts() {
        yield create(PutBlobRequestSchema, {
          part: { case: 'contentId', value: contentId },
        });
        for (let at = 0; at < data.length; at += CHUNK) {
          yield create(PutBlobRequestSchema, {
            part: { case: 'data', value: data.subarray(at, at + CHUNK) },
          });
        }
        yield create(PutBlobRequestSchema, {
          part: { case: 'sha256', value: sha256 },
        });
      }
      const answer = await rpc.putBlob(parts());
      return answer.sha256;
    },
  };
}
