import { createHash } from 'node:crypto';
import { CHUNK_CHARS } from '../../domain/chunks.js';
import {
  GENERATION,
  indexBody,
  indexName,
  RECORDS_GENERATION,
  recordsIndexBody,
  recordsIndexName,
} from './text-index.mapping.js';

describe('text index mapping', () => {
  // indices of a generation hold documents analysed by its body and cut by
  // its chunker: a change to either fails here, and comes with a new
  // GENERATION (and a new hash), but for a field added, which the index
  // there is given (create())
  it('changes with its generation only', () => {
    const made = JSON.stringify({
      GENERATION,
      RECORDS_GENERATION,
      CHUNK_CHARS,
      texts: indexBody(),
      records: recordsIndexBody(),
    });

    expect(createHash('sha256').update(made).digest('hex')).toBe(
      'f29e03c7682ca6d481b970ed146dedd6a92e8f57ea0ab6515b2ca050ea16f7d9',
    );
  });

  // as production's are named: another name is an index filled anew
  it('names the indices by their generations', () => {
    expect(indexName('unihub')).toBe('unihub-texts-g1-bm25');
    expect(recordsIndexName('unihub')).toBe('unihub-records-g1-bm25');
  });
});
