import type { ContentHash, PluginName } from '@app/kernel';
import type { TextChunk } from '../domain/chunks.js';
import {
  refId,
  type RecordKey,
  type RecordManifest,
  type RecordRef,
} from '../domain/records.js';
import { UnpackingRepository, type Unpacking } from '../domain/unpacking.js';
import {
  keyId,
  RepresentationRepository,
  type Representation,
  type RepresentationKey,
} from '../domain/representation.js';
import { Holders } from './holders.js';
import type { PluginJob } from './plugin-job.js';
import {
  ContentFacts,
  HtmlText,
  PluginJobQueue,
  TextFacts,
  SearchMetrics,
  TextIndex,
  TextIndexQueue,
  type FileFact,
  type IndexedRecordChunk,
  type SearchOutcome,
  type TextQuery,
  type UnrankedReason,
  ReleasedAnnouncer,
} from './ports.js';
import type { TextHit } from './queries.js';

// In-memory ports for the application's unit tests; plugins come from
// test/discovered-plugins.ts, content from test/in-memory-blobs.ts.

// the names links give bytes, by their hash: bytes no link holds have none
export class FakeContents extends ContentFacts {
  constructor(readonly named = new Map<ContentHash, FileFact[]>()) {
    super();
  }

  // links holding these bytes, each by its name
  static of(
    links: readonly (FileFact & { hash: ContentHash })[] = [],
  ): FakeContents {
    const contents = new FakeContents();
    for (const { hash, name, mime } of links) contents.hold(hash, name, mime);
    return contents;
  }

  // the bytes held under one more name
  hold(hash: ContentHash, name: string, mime: FileFact['mime'] = null) {
    this.named.set(hash, [...(this.named.get(hash) ?? []), { name, mime }]);
    return this;
  }

  async holding(hash: ContentHash) {
    return this.named.get(hash) ?? [];
  }

  // refs that hold bytes no link names (in their grace)
  readonly refs = new Set<ContentHash>();

  async held(hashes: readonly ContentHash[]) {
    return new Set(
      hashes.filter(
        (hash) => this.refs.has(hash) || (this.named.get(hash) ?? []).length,
      ),
    );
  }

  async *withContent() {
    for (const [hash, names] of this.named)
      if (names.length) yield { hash, names };
  }
}

// the items' texts links name, by their hash, and the titles they give
// them
export class FakeTexts extends TextFacts {
  constructor(
    readonly saved = new Map<ContentHash, string>(),
    readonly named = new Map<ContentHash, string[]>(),
  ) {
    super();
  }

  // a text named by one more link, under this title
  name(hash: ContentHash, body: string, title: string) {
    this.saved.set(hash, body);
    this.named.set(hash, [...(this.named.get(hash) ?? []), title]);
    return this;
  }

  async text(hash: ContentHash) {
    return this.saved.get(hash) ?? null;
  }

  async titles(hash: ContentHash) {
    return this.saved.has(hash) ? (this.named.get(hash) ?? []) : [];
  }

  async *texts() {
    for (const hash of this.saved.keys())
      yield { hash, names: await this.titles(hash) };
  }
}

// HTML read as it is, so a spec's strings are its texts: officeparser's
// reading is OfficeParserHtmlText's spec's
export class PlainHtmlText extends HtmlText {
  readonly read: string[][] = [];

  async textsOf(html: readonly string[]) {
    this.read.push([...html]);
    return [...html];
  }
}

// one tree per content, as saved
export class InMemoryUnpackings extends UnpackingRepository {
  readonly saved = new Map<ContentHash, Unpacking>();

  async current(hash: ContentHash) {
    return this.saved.get(hash) ?? null;
  }

  async save(unpacking: Unpacking) {
    this.saved.set(unpacking.hash, unpacking);
  }

  async removeOf(hashes: readonly ContentHash[]) {
    for (const hash of hashes) this.saved.delete(hash);
  }

  async *trees() {
    for (const { members: _, cutShort: __, ...made } of this.saved.values())
      yield made;
  }

  async holding(hash: ContentHash) {
    return [...this.saved.values()].flatMap(({ hash: container, members }) =>
      members
        .filter((member) => member.hash === hash)
        .map(({ path, mime }) => ({ container, path, mime })),
    );
  }
}

// the bytes' holders, and the members of these trees
export const holdersOf = (
  contents: ContentFacts,
  unpackings: UnpackingRepository = new InMemoryUnpackings(),
) => new Holders(contents, unpackings);

export class FakeQueue extends PluginJobQueue {
  readonly enqueued: PluginJob[] = [];
  readonly requeued: PluginJob[] = [];

  async enqueue(jobs: readonly PluginJob[]) {
    this.enqueued.push(...jobs);
  }

  async requeue(job: PluginJob) {
    this.requeued.push(job);
  }
}

const of = (
  { hash, processor }: { hash: ContentHash; processor: PluginName },
  key: RepresentationKey,
) => key.hash === hash && key.processor === processor;

export class InMemoryRepresentations extends RepresentationRepository {
  readonly saved: Representation[] = [];

  async exists(key: RepresentationKey) {
    return this.saved.some((saved) => keyId(saved) === keyId(key));
  }

  async keysOf(hashes: readonly ContentHash[]) {
    return this.saved.filter(({ hash }) => hashes.includes(hash));
  }

  async newest(hash: ContentHash, processor: PluginName) {
    return (
      this.saved
        .filter((saved) => of({ hash, processor }, saved))
        .toSorted((a, b) => b.version - a.version)[0] ?? null
    );
  }

  async *newestKeys() {
    const newest = new Map<string, RepresentationKey>();
    for (const { hash, processor, version } of this.saved) {
      const at = `${hash}:${processor}`;
      if ((newest.get(at)?.version ?? -1) < version)
        newest.set(at, { hash, processor, version });
    }
    yield* newest.values();
  }

  async save(representation: Representation) {
    this.saved.push(representation);
  }

  async removeOf(hashes: readonly ContentHash[]) {
    const gone = this.saved.filter(({ hash }) => hashes.includes(hash));
    for (const representation of gone)
      this.saved.splice(this.saved.indexOf(representation), 1);
  }
}

// What put() and putRecord() wrote, by key and by ref; `calls` says in what
// order it was asked. A search answers `hits` whatever it asks, and is kept
// in `searched`.
export class InMemoryTextIndex extends TextIndex {
  readonly texts = new Map<
    string,
    { key: RepresentationKey; chunks: readonly TextChunk[] }
  >();
  readonly records = new Map<
    string,
    { manifest: RecordManifest; chunks: readonly IndexedRecordChunk[] }
  >();
  readonly calls: string[] = [];
  readonly searched: TextQuery[] = [];
  hits: TextHit[] = [];

  async ensure() {
    this.calls.push('ensure');
  }

  async put(key: RepresentationKey, chunks: readonly TextChunk[]) {
    this.calls.push('put');
    for (const [id, text] of this.texts)
      if (of(key, text.key) && text.key.version !== key.version)
        this.texts.delete(id);
    this.texts.set(keyId(key), { key, chunks });
  }

  async remove(what: { hash: ContentHash; processor: PluginName }) {
    this.calls.push('remove');
    for (const [id, text] of this.texts)
      if (of(what, text.key)) this.texts.delete(id);
  }

  async *keys() {
    this.calls.push('keys');
    for (const { key } of this.texts.values()) yield key;
  }

  async recordManifest(ref: RecordRef) {
    return this.records.get(refId(ref))?.manifest ?? null;
  }

  async putRecord(
    manifest: RecordManifest,
    chunks: readonly IndexedRecordChunk[],
  ) {
    this.calls.push('putRecord');
    this.records.set(refId(manifest), { manifest, chunks });
  }

  async putRecordFingerprint(key: RecordKey) {
    this.calls.push('putRecordFingerprint');
    const record = this.records.get(refId(key))!;
    this.records.set(refId(key), {
      ...record,
      manifest: { ...record.manifest, fingerprint: key.fingerprint },
    });
  }

  async removeRecord(ref: RecordRef) {
    this.calls.push('removeRecord');
    this.records.delete(refId(ref));
  }

  async *recordKeys() {
    this.calls.push('recordKeys');
    for (const {
      manifest: { digest: _, ...key },
    } of this.records.values())
      yield key as RecordKey;
  }

  async search(query: TextQuery) {
    this.searched.push(query);
    return this.hits;
  }
}

export class FakeTextIndexQueue extends TextIndexQueue {
  readonly enqueued: RepresentationKey[] = [];
  readonly requeued: RepresentationKey[] = [];
  readonly records: { ref: RecordRef; change: string }[] = [];
  readonly requeuedRecords: RecordRef[] = [];

  async enqueue(key: RepresentationKey) {
    this.enqueued.push(key);
  }

  async requeue(key: RepresentationKey) {
    this.requeued.push(key);
  }

  async enqueueRecord(ref: RecordRef, change: string) {
    this.records.push({ ref, change });
  }

  async requeueRecord(ref: RecordRef) {
    this.requeuedRecords.push(ref);
  }
}

// how each search came out and how long it took, and why one kept the
// index's order
export class RecordedSearchMetrics extends SearchMetrics {
  readonly searches: { outcome: SearchOutcome; seconds: number }[] = [];
  readonly unrankedBy: UnrankedReason[] = [];

  searched(outcome: SearchOutcome, seconds: number) {
    this.searches.push({ outcome, seconds });
  }

  unranked(reason: UnrankedReason) {
    this.unrankedBy.push(reason);
  }
}

export class FakeReleased extends ReleasedAnnouncer {
  readonly announced: ContentHash[] = [];

  async unreferenced(hashes: readonly ContentHash[]) {
    this.announced.push(...hashes);
  }
}
