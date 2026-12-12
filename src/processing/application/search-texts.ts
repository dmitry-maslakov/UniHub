import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { PluginCatalog } from '../../plugins/contracts.js';
import { SearchUnavailableError } from './errors.js';
import {
  SearchMetrics,
  TextIndex,
  TextIndexUnavailableError,
  type SearchOutcome,
} from './ports.js';
import { SearchTextsQuery } from './queries.js';

// By the words, in the index's order. The scope goes to the index as it
// came: it's what the caller may read, and the index has no other say. Only
// the texts of the processors on are looked through, as only they are read;
// items' texts, names and paths are no processor's.
@QueryHandler(SearchTextsQuery)
export class SearchTexts implements IQueryHandler<SearchTextsQuery> {
  constructor(
    private readonly plugins: PluginCatalog,
    private readonly metrics: SearchMetrics,
    private readonly index: TextIndex,
  ) {}

  // timed whichever way it comes out
  async execute(query: SearchTextsQuery) {
    const started = performance.now();
    let outcome: SearchOutcome = 'failed';
    try {
      const hits = await this.search(query);
      outcome = 'ok';
      return hits;
    } finally {
      this.metrics.searched(outcome, (performance.now() - started) / 1000);
    }
  }

  private async search({ text, among, limit }: SearchTextsQuery) {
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
