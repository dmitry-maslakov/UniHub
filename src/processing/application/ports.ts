import {
  UnavailableError,
  type ContentHash,
  type MediaType,
  type PluginName,
} from '@app/kernel';
import type { TextChunk } from '../domain/chunks.js';
import type {
  RecordChunk,
  RecordKey,
  RecordManifest,
  RecordRef,
} from '../domain/records.js';
import type { RepresentationKey } from '../domain/representation.js';
import type { PluginJob } from './plugin-job.js';
import type { SearchScope, TextHit } from './queries.js';

// what processors are matched by: a name a link gives the bytes
export interface FileFact {
  name: string;
  mime: MediaType | null;
}

// Catalog's bytes, by sha256, as processing needs them: the names the links
// holding them give them (connectors-v3.md, §4: the same bytes are one,
// whoever's links name them)
export abstract class ContentFacts {
  // the names and types, each pair once, in order; none once no link holds
  // the bytes
  abstract holding(hash: ContentHash): Promise<FileFact[]>;
  // those of these hashes that catalog still holds, linked or in its grace
  abstract held(hashes: readonly ContentHash[]): Promise<Set<ContentHash>>;
  // every hash a link holds, with its names as holding() gives them
  abstract withContent(): AsyncIterable<{
    hash: ContentHash;
    names: FileFact[];
  }>;
}

// Catalog's texts of items, by sha256
export abstract class TextFacts {
  // null once no link names it
  abstract text(hash: ContentHash): Promise<string | null>;
  // the titles the links naming it give it, each once, in order; none once
  // no link names it
  abstract titles(hash: ContentHash): Promise<string[]>;
  // every text a link names, with its titles as titles() gives them
  abstract texts(): AsyncIterable<{ hash: ContentHash; names: string[] }>;
}

// HTML as plain text, as office-text reads a page: tags, scripts and styles
// left out, entities decoded, plain text as it is; a text per string, ''
// for one it can't read. Off the event loop: the strings are anyone's.
export abstract class HtmlText {
  abstract textsOf(html: readonly string[]): Promise<string[]>;
}

export abstract class PluginJobQueue {
  // Each job under its id: the same work queued again is dropped while it
  // waits or runs, and after that for as long as the queue keeps the job,
  // done or failed. So a batch that went in only in part, queued again,
  // adds what's missing.
  abstract enqueue(jobs: readonly PluginJob[]): Promise<void>;
  // Dropped only while the same work waits or runs, so a job that finished
  // or failed doesn't keep it from being queued again.
  abstract requeue(job: PluginJob): Promise<void>;
}

// words to look for (NFC, as the chunks are), among these only
export interface TextQuery {
  text: string;
  // the words' meaning, by the embedder that made the chunks' vectors;
  // without it, by the words alone
  vector?: number[];
  among: SearchScope;
  // whose texts are looked through: the processors on. One turned off keeps
  // its texts indexed, found again once it's back on
  processors: readonly PluginName[];
  // hits, at most
  size: number;
}

// a chunk as it's indexed: with its vector when there's an embedder
export interface IndexedChunk extends TextChunk {
  vector?: number[];
}

// an item's text's chunks have theirs too
export interface IndexedRecordChunk extends RecordChunk {
  vector?: number[];
}

// The processors' texts in the search index, and the records (items' texts,
// names of bytes, trees' paths: domain/records.ts). Made of postgres alone, so
// ReconcileIndex can build it again from nothing.
export abstract class TextIndex {
  // creates the index if it's missing; asks the server every time
  abstract ensure(): Promise<void>;
  // writes the chunks, then the manifest, then drops the other versions of
  // (hash, processor), newer ones too
  abstract put(
    key: RepresentationKey,
    chunks: readonly IndexedChunk[],
  ): Promise<void>;
  // every version of what a processor made of this content
  abstract remove(of: {
    hash: ContentHash;
    processor: PluginName;
  }): Promise<void>;
  // the representations indexed in full (those with a manifest)
  abstract keys(): AsyncIterable<RepresentationKey>;
  // a record's manifest as it is now, written a moment ago too; null if it
  // has none
  abstract recordManifest(ref: RecordRef): Promise<RecordManifest | null>;
  // as put() does: the chunks, the manifest, then the record's chunks of
  // another digest
  abstract putRecord(
    manifest: RecordManifest,
    chunks: readonly IndexedRecordChunk[],
  ): Promise<void>;
  // the manifest's fingerprint alone: the record is made from this now, its
  // chunks as they are
  abstract putRecordFingerprint(key: RecordKey): Promise<void>;
  abstract removeRecord(ref: RecordRef): Promise<void>;
  // the records indexed in full
  abstract recordKeys(): AsyncIterable<RecordKey>;
  // the hashes whose texts, names or paths match, best first, as
  // SearchTextsQuery answers
  abstract search(query: TextQuery): Promise<TextHit[]>;
}

// A job per key, which indexes the newest version of its (hash, processor),
// or per record, which indexes it as it is then
export abstract class TextIndexQueue {
  // dropped while the same key waits or runs, and after that for as long as
  // the queue keeps its job
  abstract enqueue(key: RepresentationKey): Promise<void>;
  // dropped only while the same key waits or runs
  abstract requeue(key: RepresentationKey): Promise<void>;
  // for what changed it (an outbox message, a tree's key): dropped as
  // enqueue() drops, so a change while its record's job runs is one more
  abstract enqueueRecord(ref: RecordRef, change: string): Promise<void>;
  // dropped only while the same record waits or runs
  abstract requeueRecord(ref: RecordRef): Promise<void>;
}

// the index can't be reached now: worth waiting out, not the job's fault
export class TextIndexUnavailableError extends UnavailableError {
  readonly reason = 'SEARCH_INDEX_UNAVAILABLE';
}

// An embedding model's server: a vector per text, in their order, all of
// the model's dimensions, cut into as many calls as the server wants. The
// signal stops it partway (indexing, at shutdown).
export abstract class Embedder {
  abstract embed(
    texts: readonly string[],
    signal?: AbortSignal,
  ): Promise<number[][]>;
}

// the same model for queries, on a server of its own: a query never waits
// behind indexing
export abstract class QueryEmbedder extends Embedder {}

// the embedder can't be reached now, or is too busy: as with the index
export class EmbedderUnavailableError extends UnavailableError {
  readonly reason = 'EMBEDDER_UNAVAILABLE';
}

// A model that reads the query and each text together, which scores how
// well a text answers it better than the index does, but slowly: it takes
// only a search's best `candidates`. null: busy with another query.
export abstract class Reranker {
  abstract readonly candidates: number;
  // a score per text, in their order, the higher the better
  abstract scores(
    query: string,
    texts: readonly string[],
  ): Promise<number[] | null>;
}

// the reranker can't be reached now, or is too busy: as with the embedder
export class RerankerUnavailableError extends UnavailableError {
  readonly reason = 'RERANKER_UNAVAILABLE';
}

// How a search came out, and why one kept the index's order: the reranker
// busy with another, away, past its time, or failing otherwise
export type SearchOutcome = 'ok' | 'failed';
export type UnrankedReason = 'busy' | 'away' | 'timeout' | 'failed';

// Searches, timed and counted for monitoring (README, Metrics)
export abstract class SearchMetrics {
  abstract searched(outcome: SearchOutcome, seconds: number): void;
  abstract unranked(reason: UnrankedReason): void;
}

// What catalog is told when bytes are let go: the hashes of the members of
// an archive that went, in the transaction of the one that drops its tree,
// so they follow it once it commits (they may still be held elsewhere, which
// each one's own handling finds out)
export abstract class ReleasedAnnouncer {
  abstract unreferenced(hashes: readonly ContentHash[]): Promise<void>;
}
