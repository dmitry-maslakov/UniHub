import { Injectable } from '@nestjs/common';
import { PluginCatalog } from '../../plugins/contracts.js';
import { SearchUnavailableError } from './errors.js';
import {
  SearchMetrics,
  TextIndex,
  TextIndexUnavailableError,
  type SearchOutcome,
} from './ports.js';
import type { SearchScope } from './queries.js';

// By the words, in the index's order. The scope goes to the index as it
// came: it's what the caller may read, and the index has no other say. Only
// the texts of the processors on are looked through, as only they are read;
// items' texts, names and paths are no processor's.
@Injectable()
export class SearchTexts {
  constructor(
    private readonly plugins: PluginCatalog,
    private readonly metrics: SearchMetrics,
    private readonly index: TextIndex,
  ) {}

  // The hashes whose newest texts of the processors on match, or whose
  // names, paths in archives or items' texts do, best first, at most
  // `limit` hits; timed whichever way it comes out
  async search(text: string, among: SearchScope, limit: number) {
    const started = performance.now();
    let outcome: SearchOutcome = 'failed';
    try {
      const hits = await this.find(text, among, limit);
      outcome = 'ok';
      return hits;
    } finally {
      this.metrics.searched(outcome, (performance.now() - started) / 1000);
    }
  }

  private async find(text: string, among: SearchScope, limit: number) {
    if (
      (!among.contents && !among.texts) ||
      (among.hashes !== null && !among.hashes.length)
    )
      return [];
    return this.index
      .search({
        // the chunks are NFC, which the analyzers fold; a query has to be too
        text: text.normalize('NFC'),
        among,
        processors: this.plugins.processorNames,
        size: limit,
      })
      .catch((err: unknown) => {
        throw err instanceof TextIndexUnavailableError
          ? new SearchUnavailableError({ cause: err })
          : err;
      });
  }
}
