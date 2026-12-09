import { Inject, Injectable } from '@nestjs/common';
import { postStrings, postText } from '../domain/post-text.js';
import {
  manifestOf,
  textEntry,
  titleEntry,
  titleNames,
  treeEntry,
  type RecordRef,
} from '../domain/records.js';
import { UnpackingRepository } from '../domain/unpacking.js';
import { embedded } from './index-text.js';
import {
  ContentFacts,
  Embedder,
  HtmlText,
  TextFacts,
  TextIndex,
} from './ports.js';

// Puts a record into the search index as it is now, or takes it out once
// nothing names what it is of: a text no link names, a hash no link holds
// or names (its title goes, and the tree of bytes), a content without a
// tree. A title is of whatever is keyed by its hash: the names links give
// bytes and the titles links give a text, so an item is found by its title
// whether it has bytes or a text. Whichever
// change a job was queued for, what's there when it runs is indexed, so one
// queued twice is harmless. A record whose chunks come out as the index has
// them gets its fingerprint alone written again, nothing embedded. A text's
// chunks go in with their vectors when there's an embedder; names and paths
// are found by their words alone, they aren't prose.
@Injectable()
export class IndexRecord {
  constructor(
    private readonly texts: TextFacts,
    private readonly contents: ContentFacts,
    private readonly unpackings: UnpackingRepository,
    private readonly html: HtmlText,
    private readonly index: TextIndex,
    // none for BM25 only
    @Inject(Embedder) private readonly embedder: Embedder | null,
  ) {}

  async run(ref: RecordRef, signal?: AbortSignal) {
    const entry = await this.entryOf(ref);
    if (!entry) return this.index.removeRecord(ref);
    const manifest = manifestOf(entry);
    const indexed = await this.index.recordManifest(ref);
    if (indexed?.digest === manifest.digest) {
      if (indexed.fingerprint !== manifest.fingerprint)
        await this.index.putRecordFingerprint(manifest);
      return;
    }
    await this.index.putRecord(
      manifest,
      ref.kind === 'text'
        ? await embedded(this.embedder, entry.chunks, signal)
        : entry.chunks,
    );
  }

  private async entryOf({ kind, id }: RecordRef) {
    switch (kind) {
      case 'text': {
        const body = await this.texts.text(id);
        if (body === null) return null;
        const read = await this.html.textsOf(
          postStrings({ title: null, raw: body }),
        );
        return textEntry(id, postText(read));
      }
      case 'title': {
        const names = [
          ...(await this.contents.holding(id)).map(({ name }) => name),
          ...(await this.texts.titles(id)),
        ];
        return titleNames(names).length ? titleEntry(id, names) : null;
      }
      case 'tree': {
        if (!(await this.contents.holding(id)).length) return null;
        const tree = await this.unpackings.current(id);
        return tree && treeEntry(tree);
      }
    }
  }
}
