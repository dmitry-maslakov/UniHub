import { errors, type Client } from '@opensearch-project/opensearch';
import { PluginName } from '@app/kernel';
import { sha256 } from '../../../../test/sha256.js';
import { TextIndexUnavailableError } from '../../application/ports.js';
import { chunksOf } from '../../domain/chunks.js';
import { OpenSearchTextIndex } from './opensearch-text-index.js';
import {
  indexBody,
  indexName,
  recordsIndexBody,
  recordsIndexName,
} from './text-index.mapping.js';

// How OpenSearch's answers are read: what's written in what order, how the
// keys are paged, and which failures are an outage. The rest runs against a
// real node
// (search-index.e2e-spec.ts, search.e2e-spec.ts).

const index = indexName('unihub');
const records = recordsIndexName('unihub');
const key = {
  hash: sha256('%PDF lecture'),
  processor: PluginName.parse('office-text'),
  version: 2,
};
const pages = (n: number) =>
  chunksOf(Array.from({ length: n }, (_, i) => `page ${i + 1}`));

const refused = (statusCode: number, type: string, reason = `${type} here`) =>
  new errors.ResponseError({
    body: { error: { type, reason }, status: statusCode },
    statusCode,
  } as ConstructorParameters<typeof errors.ResponseError>[0]);
const items = (...failed: [status: number, type: string][]) => ({
  body: {
    errors: true,
    items: failed.map(([status, type]) => ({
      index: { _index: index, status, error: { type, reason: `${type} here` } },
    })),
  },
});
const query = {
  text: 'semafor',
  among: { hashes: [key.hash], contents: true, texts: true },
  processors: [key.processor],
  size: 10,
};
const exam = sha256('<p>Exam</p>');
const post = { kind: 'text' as const, id: exam, fingerprint: 'f2' };

// the calls OpenSearchTextIndex makes, answered as indices of this
// generation that are there and take every write
function opensearch() {
  const bodies = {
    [index]: indexBody(),
    [records]: recordsIndexBody(),
  };
  const client = {
    indices: {
      create: vi.fn<(params: object) => Promise<unknown>>(async () => ({
        body: { acknowledged: true },
      })),
      getMapping: vi.fn<(params: { index: string }) => Promise<unknown>>(
        async ({ index }) => ({
          body: { [index]: { mappings: bodies[index].mappings } },
        }),
      ),
      putMapping: vi.fn(async () => ({ body: { acknowledged: true } })),
    },
    bulk: vi.fn<(params: { body: unknown[] }) => Promise<unknown>>(
      async () => ({ body: { errors: false, items: [] } }),
    ),
    index: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: {},
    })),
    deleteByQuery: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: {},
    })),
    // no document is there unless a spec says so
    exists: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: false,
    })),
    delete: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: {},
    })),
    get: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: { found: false },
    })),
    search: vi.fn<(params: object) => Promise<unknown>>(async () => ({
      body: { hits: { hits: [] } },
    })),
  };
  const text = new OpenSearchTextIndex(client as unknown as Client, {
    url: 'http://opensearch:9200',
    prefix: 'unihub',
  });
  return { client, text };
}

describe('OpenSearchTextIndex', () => {
  it('writes the chunks 200 at a time, then the manifest, then drops the other versions', async () => {
    const { client, text } = opensearch();

    await text.put(key, pages(450));

    expect(client.bulk.mock.calls.map(([{ body }]) => body.length / 2)).toEqual(
      [200, 200, 50],
    );
    expect(client.bulk.mock.calls[0][0].body.slice(0, 2)).toEqual([
      { index: { _id: `${key.hash}__office-text__2__1__0` } },
      { ...key, page: 1, chunk: 0, text: 'page 1' },
    ]);
    expect(client.index).toHaveBeenCalledWith({
      index,
      id: `${key.hash}__office-text__2`,
      body: { ...key, chunks: 450 },
      refresh: 'wait_for',
    });
    expect(client.deleteByQuery).toHaveBeenCalledWith({
      index,
      refresh: true,
      conflicts: 'proceed',
      body: {
        query: {
          bool: {
            filter: [
              { term: { hash: key.hash } },
              { term: { processor: key.processor } },
            ],
            must_not: [{ term: { version: 2 } }],
          },
        },
      },
    });
    const [bulk, manifest, drop] = [
      client.bulk.mock.invocationCallOrder.at(-1)!,
      client.index.mock.invocationCallOrder[0],
      client.deleteByQuery.mock.invocationCallOrder.at(-1)!,
    ];
    expect(bulk < manifest && manifest < drop).toBe(true);
  });

  it("makes the texts' and the records' indices the first time they are needed, once, and takes one already there", async () => {
    const { client, text } = opensearch();
    client.indices.create.mockRejectedValueOnce(
      refused(400, 'resource_already_exists_exception'),
    );

    await text.put(key, pages(1));
    await text.remove(key);

    expect(client.indices.create.mock.calls).toEqual([
      [{ index, body: indexBody() }],
      [{ index: records, body: recordsIndexBody() }],
    ]);
  });

  it('makes sure of the indices again after a write that failed', async () => {
    const { client, text } = opensearch();
    client.indices.create.mockRejectedValueOnce(
      new errors.ConnectionError('Connection Error'),
    );
    client.bulk.mockResolvedValueOnce(
      items([404, 'index_not_found_exception']),
    );

    await expect(text.put(key, pages(1))).rejects.toBeInstanceOf(
      TextIndexUnavailableError,
    );
    await expect(text.put(key, pages(1))).rejects.toThrow('bulk failed');
    await text.put(key, pages(1));

    // failed, made (2) before the bulk that failed, made (2) again
    expect(client.indices.create).toHaveBeenCalledTimes(5);
  });

  it('refuses an index of another mapping', async () => {
    for (const other of [{ generation: 0 }, undefined]) {
      const { client, text } = opensearch();
      client.indices.getMapping.mockImplementation(async ({ index }) => ({
        body: { [index]: { mappings: { _meta: other } } },
      }));

      const failed = text.put(key, pages(1));

      await expect(failed).rejects.toThrow(
        `index ${index} exists with another mapping`,
      );
      await expect(failed).rejects.not.toBeInstanceOf(
        TextIndexUnavailableError,
      );
      expect(client.bulk).not.toHaveBeenCalled();
      expect(client.indices.putMapping).not.toHaveBeenCalled();
    }
  });

  it('takes items all refused for a full disk for an outage, and writes no manifest', async () => {
    const { client, text } = opensearch();
    client.bulk.mockResolvedValue(
      items([429, 'cluster_block_exception'], [429, 'cluster_block_exception']),
    );

    await expect(text.put(key, pages(2))).rejects.toBeInstanceOf(
      TextIndexUnavailableError,
    );
    expect(client.index).not.toHaveBeenCalled();
  });

  it('takes an index it cannot make for a full disk for an outage', async () => {
    const { client, text } = opensearch();
    client.indices.create.mockRejectedValue(
      refused(403, 'index_create_block_exception'),
    );

    await expect(text.put(key, pages(1))).rejects.toBeInstanceOf(
      TextIndexUnavailableError,
    );
  });

  it('takes a node away or stuck for an outage, of the unavailable kind the edges answer', async () => {
    const { client, text } = opensearch();
    const timeout = new errors.TimeoutError('Request timed out', {} as never);
    client.deleteByQuery.mockRejectedValue(timeout);

    const failed = text.remove(key);

    await expect(failed).rejects.toBeInstanceOf(TextIndexUnavailableError);
    await expect(failed).rejects.toMatchObject({
      kind: 'unavailable',
      reason: 'SEARCH_INDEX_UNAVAILABLE',
      cause: timeout,
    });
  });

  it('fails a write whose items fail otherwise, saying why, with no manifest', async () => {
    const { client, text } = opensearch();
    client.bulk.mockResolvedValue(
      items(
        [429, 'cluster_block_exception'],
        [400, 'mapper_parsing_exception'],
        [400, 'mapper_parsing_exception'],
        [400, 'illegal_argument_exception'],
      ),
    );

    const failed = text.put(key, pages(4));

    await expect(failed).rejects.toThrow(
      'bulk failed: cluster_block_exception: cluster_block_exception here; mapper_parsing_exception: mapper_parsing_exception here; mapper_parsing_exception: mapper_parsing_exception here',
    );
    await expect(failed).rejects.not.toBeInstanceOf(TextIndexUnavailableError);
    expect(client.index).not.toHaveBeenCalled();
  });

  // what it replaced found by the drop once the manifest's refresh shows it
  it('replaces a record as a text: its manifest refreshed, then its chunks made from something else dropped', async () => {
    const { client, text } = opensearch();
    client.exists.mockResolvedValue({ body: true });

    await text.putRecord(post, []);

    expect(client.index).toHaveBeenCalledWith({
      index: records,
      id: `text__${exam}`,
      body: {
        kind: 'text',
        record: exam,
        fingerprint: 'f2',
        chunks: 0,
      },
      refresh: 'wait_for',
    });
    expect(client.deleteByQuery).toHaveBeenCalledWith({
      index: records,
      refresh: true,
      conflicts: 'proceed',
      body: {
        query: {
          bool: {
            filter: [{ term: { kind: 'text' } }, { term: { record: exam } }],
            must_not: [{ term: { fingerprint: 'f2' } }],
          },
        },
      },
    });
    expect(
      client.index.mock.invocationCallOrder[0] <
        client.deleteByQuery.mock.invocationCallOrder.at(-1)!,
    ).toBe(true);
  });

  it('replaces a record whose manifest is missing but whose chunks are there, as one with a manifest', async () => {
    const { client, text } = opensearch();
    client.exists.mockImplementation(async ({ id }: { id?: string }) => ({
      body: id === `text__${exam}__0`,
    }));

    await text.putRecord(post, [{ hash: key.hash, text: 'Exam' }]);

    expect(client.index).toHaveBeenCalledWith(
      expect.objectContaining({ id: `text__${exam}`, refresh: 'wait_for' }),
    );
    expect(client.deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          query: expect.objectContaining({
            bool: expect.objectContaining({
              must_not: [{ term: { fingerprint: 'f2' } }],
            }),
          }),
        },
      }),
    );
  });

  it('removes all of a record, its manifest first, refreshed for the drop to see the chunks', async () => {
    const { client, text } = opensearch();
    const all = {
      bool: {
        filter: [{ term: { kind: 'title' } }, { term: { record: key.hash } }],
      },
    };

    await text.removeRecord({ kind: 'title', id: key.hash });
    client.exists.mockResolvedValue({ body: true });
    await text.removeRecord({ kind: 'title', id: key.hash });

    expect(client.delete.mock.calls).toEqual([
      [
        { index: records, id: `title__${key.hash}`, refresh: 'wait_for' },
        { ignore: [404] },
      ],
    ]);
    expect(client.deleteByQuery.mock.calls).toEqual([
      [expect.objectContaining({ body: { query: all } })],
      [expect.objectContaining({ body: { query: all } })],
    ]);
    expect(
      client.delete.mock.invocationCallOrder[0] <
        client.deleteByQuery.mock.invocationCallOrder[1],
    ).toBe(true);
  });

  it("reads a record's manifest as a get sees it, none when it has none", async () => {
    const { client, text } = opensearch();
    const { id, ...fields } = post;
    // a manifest written before fingerprints alone decided, with its digest
    client.get.mockResolvedValueOnce({
      body: {
        found: true,
        _source: { ...fields, record: id, chunks: 3, digest: 'd1' },
      },
    });

    expect(await text.recordManifest(post)).toEqual(post);
    expect(await text.recordManifest(post)).toBeNull();
    expect(client.get).toHaveBeenCalledWith(
      { index: records, id: `text__${exam}` },
      { ignore: [404] },
    );
  });

  it('removes every version of a text', async () => {
    const { client, text } = opensearch();

    await text.remove(key);

    expect(client.deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          query: {
            bool: {
              filter: [
                { term: { hash: key.hash } },
                { term: { processor: key.processor } },
              ],
            },
          },
        },
      }),
    );
  });

  it('lists the manifests page by page', async () => {
    const { client, text } = opensearch();
    const older = { ...key, version: 1 };
    client.search
      .mockResolvedValueOnce({
        body: {
          aggregations: {
            keys: { buckets: [{ key: older }], after_key: older },
          },
        },
      })
      .mockResolvedValueOnce({
        body: { aggregations: { keys: { buckets: [{ key }] } } },
      });

    const keys = [];
    for await (const listed of text.keys()) keys.push(listed);

    expect(keys).toEqual([older, key]);
    const asked = client.search.mock.calls.map(([params]) => params);
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toHaveProperty('body.aggs.keys.composite.after');
    expect(asked[1]).toMatchObject({
      index,
      body: { aggs: { keys: { composite: { after: older } } } },
    });
  });

  it("lists the records' manifests as their keys", async () => {
    const { client, text } = opensearch();
    const { id, ...fields } = post;
    client.search.mockResolvedValueOnce({
      body: {
        aggregations: {
          keys: { buckets: [{ key: { ...fields, record: id } }] },
        },
      },
    });

    const keys = [];
    for await (const listed of text.recordKeys()) keys.push(listed);

    expect(keys).toEqual([post]);
    expect(client.search.mock.calls[0][0]).toMatchObject({ index: records });
  });

  it('takes a search stuck past its time for an outage', async () => {
    const { client, text } = opensearch();
    client.search.mockRejectedValue(
      new errors.TimeoutError('Request timed out', {} as never),
    );

    await expect(text.search(query)).rejects.toBeInstanceOf(
      TextIndexUnavailableError,
    );
  });
});
