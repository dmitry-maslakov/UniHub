import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { API, Client, Types } from '@opensearch-project/opensearch';
import type { ContentHash, PluginName } from '@app/kernel';
import { opensearchConfig } from '../../../platform/search/opensearch.config.js';
import { OPENSEARCH } from '../../../platform/search/opensearch.module.js';
import { TextIndex, type TextQuery } from '../../application/ports.js';
import type { TextChunk } from '../../domain/chunks.js';
import {
  refId,
  type RecordChunk,
  type RecordKey,
  type RecordRef,
} from '../../domain/records.js';
import type { RepresentationKey } from '../../domain/representation.js';
import { bulkError, isAlreadyThere, translated } from './opensearch-errors.js';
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
  recordsIndexBody,
  recordsIndexName,
} from './text-index.mapping.js';
import { contentHits, keywordBody } from './text-index.search.js';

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
type ManifestFields = RecordFields & { chunks: number };

// The indices, the texts' and the records', made when first written to, so
// the app starts while OpenSearch is away, again after a write that failed,
// and by every ensure() (the hourly ReconcileIndex), which brings back one
// lost meanwhile. A search reads both indices.
@Injectable()
export class OpenSearchTextIndex extends TextIndex {
  private readonly index: string;
  private readonly records: string;
  private ensured?: Promise<void>;

  constructor(
    @Inject(OPENSEARCH) private readonly client: Client,
    @Inject(opensearchConfig.KEY)
    { prefix }: ConfigType<typeof opensearchConfig>,
  ) {
    super();
    this.index = indexName(prefix);
    this.records = recordsIndexName(prefix);
  }

  ensure() {
    return this.translating(() => this.create());
  }

  put(key: RepresentationKey, chunks: readonly TextChunk[]) {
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
    const { kind, record, fingerprint } = body._source as ManifestFields;
    return { kind, id: record, fingerprint } as RecordKey;
  }

  // As a text is written, but a record's manifest waits for the refresh
  // only when it replaces one, for the drop to find what it replaced: one
  // written the first time, as a backfill writes them all, replaces nothing
  // (gets are real-time, searches aren't) and is searchable within the
  // second. One whose manifest is missing but whose chunks aren't, a write
  // that failed partway, is replaced as well.
  putRecord(key: RecordKey, chunks: readonly RecordChunk[]) {
    return this.onIndex(async () =>
      this.writing(
        recordDocs(key, chunks),
        recordManifest(key, chunks.length),
        (await this.isThere(key)) ? recordOf(key, key.fingerprint) : null,
        this.records,
      ),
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

  // Not after making sure of the indices, which waits the client's 30 s on
  // a stuck node: one not made yet has nothing to find. One of another
  // mapping is for the writes to refuse.
  async search(query: TextQuery) {
    const { body } = await this.translating(() =>
      this.client.search(
        {
          index: [this.index, this.records],
          ignore_unavailable: true,
          body: keywordBody(query),
        },
        { requestTimeout: SEARCH_TIMEOUT_MS },
      ),
    );
    return contentHits(body.hits.hits);
  }

  // the indices with their generation's mapping, each made if missing
  private async create() {
    await this.made(this.index, indexBody());
    await this.made(this.records, recordsIndexBody());
  }

  // One of this generation made before a field was added gets it: putting
  // a mapping adds the fields it lacks, and refuses one that differs.
  private async made(index: string, body: ReturnType<typeof indexBody>) {
    await this.client.indices.create({ index, body }).catch((err: unknown) => {
      if (!isAlreadyThere(err)) throw err;
    });
    const { body: mapping } = await this.client.indices.getMapping({ index });
    // made by hand, or by a write to a node left to create unihub-* indices
    // (the compose files tell it not to): not this generation's analyzers
    if (!isDeepStrictEqual(mapping[index]?.mappings._meta, body.mappings._meta))
      throw new Error(`index ${index} exists with another mapping: delete it`);
    await this.client.indices.putMapping({
      index,
      body: { properties: body.mappings.properties },
    });
  }

  // A text's or a record's chunks, BULK a request, then its manifest, then
  // the documents of its other versions dropped, if it has any. The manifest comes only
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

  // the indices made sure of once, then op; made sure of again after an op
  // that failed, so one lost meanwhile is made again by the next attempt
  private onIndex<T>(op: () => Promise<T>) {
    return this.translating(async () => {
      await this.ready();
      return op().catch((err: unknown) => {
        this.ensured = undefined;
        throw err;
      });
    });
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
