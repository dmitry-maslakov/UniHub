import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { API, Client, Types } from '@opensearch-project/opensearch';
import pRetry from 'p-retry';
import type { ContentHash, PluginName } from '@app/kernel';
import { opensearchConfig } from '../../../platform/search/opensearch.config.js';
import { OPENSEARCH } from '../../../platform/search/opensearch.module.js';
import {
  TextIndex,
  type IndexedChunk,
  type IndexedRecordChunk,
  type TextQuery,
} from '../../application/ports.js';
import {
  refId,
  type RecordKey,
  type RecordManifest,
  type RecordRef,
} from '../../domain/records.js';
import type { RepresentationKey } from '../../domain/representation.js';
import { textSearchConfig } from '../../text-search.config.js';
import {
  bulkError,
  isAlreadyThere,
  isGone,
  translated,
} from './opensearch-errors.js';
import {
  chunkDocs,
  firstChunk,
  manifest,
  manifestKeys,
  recordDocs,
  recordManifest,
  recordManifestKeys,
  recordOf,
  versionsOf,
} from './text-index.documents.js';
import {
  indexBody,
  indexName,
  PIPELINE,
  pipelineName,
  recordsIndexBody,
  recordsIndexName,
} from './text-index.mapping.js';
import { contentHits, searchRequest } from './text-index.search.js';

// documents per bulk request
const BULK = 200;
// Someone waits on a search: one stuck past this is an outage, not a wait
// of the client's 30 s, which writes keep.
const SEARCH_TIMEOUT_MS = 5_000;

// what keys() reads of a composite aggregation: put() wrote the keys, they're
// read back as them
interface KeysPage<K> {
  buckets: { key: K }[];
  after_key?: Types.Common_Aggregations.CompositeAggregateKey;
}

// a record's manifest, as putRecord() wrote it
type RecordFields = Omit<RecordKey, 'id'> & { record: RecordKey['id'] };
type ManifestFields = RecordFields & { digest: string; chunks: number };

// The records of the texts' index from before they had one of their own:
// keyed by catalog's ids, of kinds no search asks for but a tree's
const LEGACY_RECORDS = { exists: { field: 'kind' } };

// The indices, the texts' and the records', and with vectors the hybrid
// search pipeline, made when first used, and made again when a write or a
// read finds any gone (then tried once more), so the app starts while
// OpenSearch is away and outlives a new volume or a deleted index or
// pipeline. A search reads both indices.
@Injectable()
export class OpenSearchTextIndex extends TextIndex {
  private readonly index: string;
  private readonly body: ReturnType<typeof indexBody>;
  private readonly records: string;
  private readonly recordsBody: ReturnType<typeof recordsIndexBody>;
  // none without vectors: a keyword search takes no pipeline
  private readonly pipeline: string | null;
  private ensured?: Promise<void>;

  constructor(
    @Inject(OPENSEARCH) private readonly client: Client,
    @Inject(opensearchConfig.KEY)
    { prefix }: ConfigType<typeof opensearchConfig>,
    @Inject(textSearchConfig.KEY)
    { embedding }: ConfigType<typeof textSearchConfig>,
  ) {
    super();
    this.index = indexName(prefix, embedding);
    this.body = indexBody(embedding);
    this.records = recordsIndexName(prefix, embedding);
    this.recordsBody = recordsIndexBody(embedding);
    this.pipeline = embedding && pipelineName(prefix);
  }

  ensure() {
    return this.translating(() => this.create());
  }

  put(key: RepresentationKey, chunks: readonly IndexedChunk[]) {
    return this.onIndex(() =>
      this.writing(
        chunkDocs(key, chunks),
        manifest(key, chunks.length),
        versionsOf(key, key.version),
        this.index,
      ),
    );
  }

  async remove(of: { hash: ContentHash; processor: PluginName }) {
    await this.onIndex(() => this.deleting(this.index, versionsOf(of)));
  }

  async *keys() {
    yield* this.pages<RepresentationKey>(this.index, manifestKeys);
  }

  async recordManifest(ref: RecordRef) {
    const { body } = await this.onIndex(() =>
      this.client.get(
        { index: this.records, id: refId(ref) },
        { ignore: [404] },
      ),
    );
    if (!body.found) return null;
    const { record, chunks: _, ...manifest } = body._source as ManifestFields;
    return { ...manifest, id: record } as RecordManifest;
  }

  // As a text is written, but a record's manifest waits for the refresh
  // only when it replaces one, for the drop to find what it replaced: one
  // written the first time, as a backfill writes them all, replaces nothing
  // (gets are real-time, searches aren't) and is searchable within the
  // second. One whose manifest is missing but whose chunks aren't, a write
  // that failed partway, is replaced as well.
  putRecord(manifest: RecordManifest, chunks: readonly IndexedRecordChunk[]) {
    return this.onIndex(async () =>
      this.writing(
        recordDocs(manifest, chunks),
        recordManifest(manifest, chunks.length),
        (await this.isThere(manifest))
          ? recordOf(manifest, manifest.digest)
          : null,
        this.records,
      ),
    );
  }

  // its chunks are as they were, so nothing waits on a refresh
  async putRecordFingerprint(key: RecordKey) {
    await this.onIndex(() =>
      this.client.update({
        index: this.records,
        id: refId(key),
        body: { doc: { fingerprint: key.fingerprint } },
      }),
    );
  }

  // its manifest first, if anything of it is there, its refresh showing the
  // chunks to the drop
  async removeRecord(ref: RecordRef) {
    await this.onIndex(async () => {
      if (await this.isThere(ref))
        await this.client.delete(
          { index: this.records, id: refId(ref), refresh: 'wait_for' },
          { ignore: [404] },
        );
      await this.deleting(this.records, recordOf(ref));
    });
  }

  async *recordKeys() {
    for await (const { record, ...key } of this.pages<RecordFields>(
      this.records,
      recordManifestKeys,
    ))
      yield { ...key, id: record } as RecordKey;
  }

  // Not after making sure of the index, which waits the client's 30 s on a
  // stuck node (twice): a search finds the index or the pipeline gone by
  // itself, answered at once, and only then makes them. One of another
  // mapping is for the writes to refuse.
  async search(query: TextQuery) {
    const { body } = await this.onIndex(
      () =>
        this.client.search(
          {
            index: [this.index, this.records],
            ...searchRequest(query, this.pipeline),
          },
          { requestTimeout: SEARCH_TIMEOUT_MS },
        ),
      { first: false },
    );
    return contentHits(body.hits.hits);
  }

  // The pipeline put (the same again is harmless) and the indices with
  // their generation's mapping, each made if missing; then the texts'
  // index rid of the records it held before they had their own.
  private async create() {
    if (this.pipeline)
      await this.client.searchPipeline.put({
        id: this.pipeline,
        body: PIPELINE,
      });
    await this.made(this.index, this.body);
    await this.made(this.records, this.recordsBody);
    await this.deleting(this.index, LEGACY_RECORDS);
  }

  // One of this generation made before a field was added gets it: putting
  // a mapping adds the fields it lacks, and refuses one that differs.
  private async made(index: string, body: ReturnType<typeof indexBody>) {
    await this.client.indices.create({ index, body }).catch((err: unknown) => {
      if (!isAlreadyThere(err)) throw err;
    });
    const { body: mapping } = await this.client.indices.getMapping({ index });
    // made by hand, or by a write to a node left to create unihub-* indices
    // (the compose files tell it not to): not this generation's analyzers,
    // nor this model's vectors
    if (!isDeepStrictEqual(mapping[index]?.mappings._meta, body.mappings._meta))
      throw new Error(`index ${index} exists with another mapping: delete it`);
    await this.client.indices.putMapping({
      index,
      body: { properties: body.mappings.properties },
    });
  }

  // A text's or a record's chunks, BULK a request, then its manifest, then
  // the documents of its other versions dropped, if it has any. Called in
  // one try, so an index gone midway is filled anew. The manifest comes only
  // once every chunk is in (bulk isn't atomic); before a drop its refresh
  // shows the chunks to it and to a search.
  private async writing(
    docs: object[][],
    { id, body }: { id: string; body: object },
    others: Types.Common_QueryDsl.QueryContainer | null,
    index: string,
  ) {
    for (let i = 0; i < docs.length; i += BULK) {
      const { body } = await this.client.bulk({
        index,
        body: docs.slice(i, i + BULK).flat(),
      });
      if (body.errors) throw bulkError(body.items);
    }
    await this.client.index({
      index,
      id,
      body,
      ...(others && { refresh: 'wait_for' as const }),
    });
    if (others) await this.deleting(index, others);
  }

  // whether a record's document is there, as a get sees it: at once
  private async has(id: string) {
    return (await this.client.exists({ index: this.records, id })).body;
  }

  // anything of a record: its manifest, or its first chunk without one
  private async isThere(ref: RecordRef) {
    return (await this.has(refId(ref))) || this.has(firstChunk(ref));
  }

  // the keys a composite aggregation buckets, paged by its after_key
  private async *pages<K>(
    index: string,
    query: (after?: KeysPage<K>['after_key']) => API.Search_RequestBody,
  ) {
    let after: KeysPage<K>['after_key'];
    do {
      const { body } = await this.onIndex(() =>
        this.client.search({ index, body: query(after) }),
      );
      const page = body.aggregations?.keys as unknown as KeysPage<K>;
      yield* page.buckets.map(({ key }) => key);
      after = page.after_key;
    } while (after);
  }

  private ready() {
    this.ensured ??= this.create().catch((err: unknown) => {
      this.ensured = undefined;
      throw err;
    });
    return this.ensured;
  }

  // the index made sure of `first`, or only once op finds it (or the
  // pipeline) gone
  private onIndex<T>(op: () => Promise<T>, { first = true } = {}) {
    return this.translating(() =>
      pRetry(
        async (attempt) => {
          if (first || attempt > 1) await this.ready();
          return op();
        },
        {
          retries: 1,
          minTimeout: 0,
          shouldRetry: ({ error }) => isGone(error),
          onFailedAttempt: ({ error }) => {
            if (isGone(error)) this.ensured = undefined;
          },
        },
      ),
    );
  }

  private async translating<T>(op: () => Promise<T>) {
    try {
      return await op();
    } catch (err) {
      throw translated(err);
    }
  }

  private deleting(index: string, query: Types.Common_QueryDsl.QueryContainer) {
    return this.client.deleteByQuery({
      index,
      refresh: true,
      conflicts: 'proceed',
      body: { query },
    });
  }
}
