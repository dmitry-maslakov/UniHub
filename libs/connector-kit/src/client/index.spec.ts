import { createHash } from 'node:crypto';
import { createRouterTransport } from '@connectrpc/connect';
import {
  Hub,
  PutBlobResponseSchema,
} from '../gen/unihub/connector/v2/hub_pb.js';
import { create } from '@bufbuild/protobuf';
import { createHubClient } from './index.js';

const data = new Uint8Array(600 * 1024).map((_, i) => i % 251);
const sha = createHash('sha256').update(data).digest('hex');

describe('putBlob', () => {
  it('streams the id, the data in chunks and the sha256 last, over h2', async () => {
    const seen: string[] = [];
    let received = 0;
    const transport = createRouterTransport(({ service }) => {
      service(Hub, {
        async putBlob(parts) {
          for await (const part of parts) {
            seen.push(part.part.case!);
            if (part.part.case === 'data') received += part.part.value.length;
            if (part.part.case === 'sha256') expect(part.part.value).toBe(sha);
          }
          return create(PutBlobResponseSchema, { sha256: sha });
        },
      });
    });
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'grpc',
      token: 't',
      transport,
    });
    expect(await client.putBlob('canvas.ftn/file:1@t', data)).toBe(sha);
    expect(seen[0]).toBe('contentId');
    expect(seen.at(-1)).toBe('sha256');
    expect(seen.filter((c) => c === 'data')).toHaveLength(3);
    expect(received).toBe(data.length);
  });

  it('PUTs it with the token over http1', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createHubClient({
      baseUrl: 'http://hub:50051',
      protocol: 'connect-http1',
      token: 'run-token',
      fetch: async (url, init) => {
        calls.push({ url: (url as URL).href, init: init! });
        return new Response(null, { status: 204 });
      },
    });
    expect(await client.putBlob('a/b@1:2', data)).toBe(sha);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`http://hub:50051/blobs/a%2Fb%401%3A2`);
    expect(calls[0].init.method).toBe('PUT');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer run-token');
    expect(headers['x-unihub-sha256']).toBe(sha);
  });

  it('keeps the API path of the base url over http1', async () => {
    const urls: string[] = [];
    const client = createHubClient({
      baseUrl: 'http://hub/api/connector/v2',
      protocol: 'connect-http1',
      token: 't',
      fetch: async (url) => {
        urls.push((url as URL).href);
        return new Response(null, { status: 204 });
      },
    });
    await client.putBlob('a/b@1:2', data);
    expect(urls).toEqual(['http://hub/api/connector/v2/blobs/a%2Fb%401%3A2']);
  });

  async function* pieces() {
    for (let at = 0; at < data.length; at += 100_000) {
      yield data.subarray(at, at + 100_000);
    }
  }

  it('streams an async iterable over h2, hashing as it goes', async () => {
    let got = '';
    let received = 0;
    const transport = createRouterTransport(({ service }) => {
      service(Hub, {
        async putBlob(parts) {
          for await (const part of parts) {
            if (part.part.case === 'data') received += part.part.value.length;
            if (part.part.case === 'sha256') got = part.part.value;
          }
          return create(PutBlobResponseSchema, { sha256: got });
        },
      });
    });
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'grpc',
      token: 't',
      transport,
    });
    expect(await client.putBlob('x@1', pieces())).toBe(sha);
    expect(got).toBe(sha);
    expect(received).toBe(data.length);
  });

  it('streams an async iterable over http1 without a hash header', async () => {
    let body = 0;
    let headers: Record<string, string> = {};
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'connect-http1',
      token: 't',
      fetch: async (_url, init) => {
        headers = init!.headers as Record<string, string>;
        for await (const c of init!
          .body as unknown as AsyncIterable<Uint8Array>) {
          body += c.length;
        }
        return new Response(sha, { status: 200 });
      },
    });
    expect(await client.putBlob('x@1', pieces())).toBe(sha);
    expect(body).toBe(data.length);
    expect(headers['x-unihub-sha256']).toBeUndefined();
  });

  it('fails when the hub has another hash than the one sent', async () => {
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'connect-http1',
      token: 't',
      fetch: async (_url, init) => {
        for await (const _ of init!
          .body as unknown as AsyncIterable<Uint8Array>);
        return new Response('00', { status: 200 });
      },
    });
    await expect(client.putBlob('x@1', pieces())).rejects.toThrow(
      /the hub has/,
    );
  });

  it('says what the hub answered when it refuses', async () => {
    const client = createHubClient({
      baseUrl: 'http://hub',
      protocol: 'connect-http1',
      token: 't',
      fetch: async () => new Response('too large', { status: 413 }),
    });
    await expect(client.putBlob('x@1', data)).rejects.toThrow(/413 too large/);
  });
});
