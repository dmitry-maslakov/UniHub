import { Injectable } from '@nestjs/common';
import { postStrings, postText } from '../domain/post-text.js';
import {
  textEntry,
  titleEntry,
  titleNames,
  treeEntry,
  type RecordRef,
} from '../domain/records.js';
import { UnpackingRepository } from '../domain/unpacking.js';
import { ContentFacts, HtmlText, TextFacts, TextIndex } from './ports.js';

// Puts a record into the search index as it is now, or takes it out once
// nothing names what it is of: a text no link names, a hash no link holds
// or names (its title goes, and the tree of bytes), a content without a
// tree. A title is of whatever is keyed by its hash: the names links give
// bytes and the titles links give a text, so an item is found by its title
// whether it has bytes or a text. Whichever
// change a job was queued for, what's there when it runs is indexed, so one
// queued twice is harmless. One the index holds made from the same is left
// as it is.
@Injectable()
export class IndexRecord {
  constructor(
    private readonly texts: TextFacts,
    private readonly contents: ContentFacts,
    private readonly unpackings: UnpackingRepository,
    private readonly html: HtmlText,
    private readonly index: TextIndex,
  ) {}

  async run(ref: RecordRef) {
    const entry = await this.entryOf(ref);
    if (!entry) return this.index.removeRecord(ref);
    const indexed = await this.index.recordManifest(ref);
    if (indexed?.fingerprint === entry.key.fingerprint) return;
    await this.index.putRecord(entry.key, entry.chunks);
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
