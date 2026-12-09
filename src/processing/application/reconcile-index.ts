import { Injectable } from '@nestjs/common';
import type { ContentHash } from '@app/kernel';
import { PluginCatalog } from '../../plugins/contracts.js';
import {
  refId,
  textKey,
  titleKey,
  titleNames,
  treeKey,
  type RecordKey,
} from '../domain/records.js';
import {
  keyId,
  RepresentationRepository,
  type RepresentationKey,
} from '../domain/representation.js';
import { UnpackingRepository } from '../domain/unpacking.js';
import { ContentFacts, TextFacts, TextIndex, TextIndexQueue } from './ports.js';

// Puts the search index back in step with postgres: queues what it lacks
// of the processors on (a lost job, a deleted index) and what it holds that
// isn't newest (an older version, a newer one postgres lost, a text it no
// longer has), which the job replaces or takes out. A text of a processor
// turned off is left as it is: searches leave it out (SearchTexts), so one
// turned back on is found again at once; but one the index lacks waits for
// its processor, as no search could find it. The records likewise: each
// text a link names, title of a hash a link holds or names (by the names
// and titles the links give it) and tree of bytes a link holds, if the
// index lacks it or holds it made from something else (named anew: catalog
// tells nothing of a rename), and those it holds of none (a text or bytes
// no link names any longer).
@Injectable()
export class ReconcileIndex {
  constructor(
    private readonly index: TextIndex,
    private readonly representations: RepresentationRepository,
    private readonly queue: TextIndexQueue,
    private readonly plugins: PluginCatalog,
    private readonly itemTexts: TextFacts,
    private readonly contents: ContentFacts,
    private readonly unpackings: UnpackingRepository,
  ) {}

  // how many jobs it queued
  async run() {
    // asked every time, so a run brings back an index lost since the last
    await this.index.ensure();
    return (await this.texts()) + (await this.records());
  }

  private async texts() {
    const indexed = new Map<string, RepresentationKey>();
    for await (const key of this.index.keys()) indexed.set(keyId(key), key);
    const on = new Set(this.plugins.processorNames);
    let queued = 0;
    for await (const key of this.representations.newestKeys()) {
      if (indexed.delete(keyId(key)) || !on.has(key.processor)) continue;
      await this.queue.requeue(key);
      queued++;
    }
    for (const key of indexed.values()) await this.queue.requeue(key);
    return queued + indexed.size;
  }

  private async records() {
    const indexed = new Map<string, RecordKey>();
    for await (const key of this.index.recordKeys())
      indexed.set(refId(key), key);
    let queued = 0;
    for await (const key of this.recordKeys()) {
      const had = indexed.get(refId(key));
      indexed.delete(refId(key));
      if (had?.fingerprint === key.fingerprint) continue;
      await this.queue.requeueRecord(key);
      queued++;
    }
    for (const key of indexed.values()) await this.queue.requeueRecord(key);
    return queued + indexed.size;
  }

  // every record there is, keyed as it would be indexed now: a title of
  // every hash a link holds or names, by the names of both (as IndexRecord
  // makes it), a tree only of bytes a link holds
  private async *recordKeys() {
    const titled = new Map<ContentHash, string[]>();
    for await (const { hash, names } of this.itemTexts.texts()) {
      yield textKey(hash);
      titled.set(hash, names);
    }
    const held = new Set<string>();
    const title = (hash: ContentHash, names: string[]) =>
      titleNames(names).length ? [titleKey(hash, names)] : [];
    for await (const { hash, names } of this.contents.withContent()) {
      held.add(hash);
      yield* title(hash, [
        ...names.map(({ name }) => name),
        ...(titled.get(hash) ?? []),
      ]);
      titled.delete(hash);
    }
    for (const [hash, names] of titled) yield* title(hash, names);
    for await (const tree of this.unpackings.trees())
      if (held.has(tree.hash)) yield treeKey(tree);
  }
}
