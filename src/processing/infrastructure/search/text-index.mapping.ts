import type { API, Types } from '@opensearch-project/opensearch';

// Part of the index's name: raised with any change to its settings, to a
// field of its mapping or to the chunker (chunks.ts), so the new index is
// filled anew from Postgres next to the old one. A field added needs none:
// OpenSearchTextIndex puts it into the index there, whose documents go on
// as they were.
export const GENERATION = 1;

// The texts' index: BM25, named as it was when vectors were an option, so
// it isn't made anew
export const indexName = (prefix: string) =>
  `${prefix}-texts-g${GENERATION}-bm25`;

// The records' own index (records.ts: items' texts, names of bytes, trees'
// paths), with a generation of its own
export const RECORDS_GENERATION = 1;

export const recordsIndexName = (prefix: string) =>
  `${prefix}-records-g${RECORDS_GENERATION}-bm25`;

// The same folding in every analyzer, so that Cyrillic, Latin and Latin
// without č ć š ž đ give the same tokens. Stock lowercase and asciifolding
// stand in for ICU, which the stock image lacks, and fold precomposed letters
// only: chunksOf makes the text NFC, and a query is to be too (some PDFs
// give č as c and a caron). dj → d makes Đorđe and Djordje one.
const fold = [
  'lowercase',
  'serbian_normalization',
  'asciifolding',
  'uh_dj_to_d',
];

const analysis: Types.Indices_Common.IndexSettingsAnalysis = {
  tokenizer: {
    code_tokenizer: {
      type: 'char_group',
      // not at . / _ : they stay in an identifier (System.out.println, src/main.c)
      tokenize_on_chars: [
        'whitespace',
        ...'( ) [ ] { } < > , ; " \' ` = + * ! ? & | ^ % ~ \\'.split(' '),
      ],
      max_token_length: 255,
    },
  },
  filter: {
    uh_dj_to_d: {
      type: 'pattern_replace',
      pattern: 'dj',
      replacement: 'd',
      all: true,
    },
    // not in OpenSearch's docs, it falls back to Lucene's SerbianStemmer:
    // search-analysis.e2e-spec.ts pins what it does
    uh_sr_stem: { type: 'stemmer', language: 'serbian' },
    uh_code_split: {
      type: 'word_delimiter_graph',
      preserve_original: true,
      split_on_case_change: true,
      split_on_numerics: false,
      generate_word_parts: true,
      generate_number_parts: true,
      catenate_words: false,
      catenate_numbers: false,
      catenate_all: false,
      stem_english_possessive: false,
      adjust_offsets: true,
    },
    // IOException → IO, Exception
    uh_code_acronym: {
      type: 'pattern_capture',
      preserve_original: true,
      patterns: [
        String.raw`(\p{Lu}+)(?=\p{Lu}\p{Ll})`,
        String.raw`(?<=\p{Lu})(\p{Lu}\p{Ll}+)`,
      ],
    },
    uh_en_possessive: { type: 'stemmer', language: 'possessive_english' },
    uh_en_stop: { type: 'stop', stopwords: '_english_' },
    uh_en_stem: { type: 'stemmer', language: 'english' },
  },
  analyzer: {
    uh_fold: { type: 'custom', tokenizer: 'standard', filter: fold },
    uh_sr: {
      type: 'custom',
      tokenizer: 'standard',
      filter: [...fold, 'uh_sr_stem'],
    },
    uh_en: {
      type: 'custom',
      tokenizer: 'standard',
      filter: ['uh_en_possessive', ...fold, 'uh_en_stop', 'uh_en_stem'],
    },
    uh_code_index: {
      type: 'custom',
      tokenizer: 'code_tokenizer',
      filter: [
        'uh_code_split',
        'uh_code_acronym',
        ...fold,
        'remove_duplicates',
        'flatten_graph',
      ],
    },
    uh_code_search: {
      type: 'custom',
      tokenizer: 'code_tokenizer',
      filter: ['uh_code_split', ...fold],
    },
  },
};

// Chunks of texts and a manifest per text; the records' chunks and a
// manifest per record (text-index.documents.ts), each in an
// index of its own of the same mapping, which a search reads both of. The
// body of PUT /<index>; `_meta` says what made it.
const bodyOf = (made: { generation: number; of?: 'records' }) =>
  ({
    settings: {
      index: {
        number_of_shards: 1,
        number_of_replicas: 0,
        'highlight.max_analyzed_offset': 1_000_000,
      },
      analysis,
    },
    mappings: {
      dynamic: 'strict',
      _meta: made,
      properties: {
        // what a hit is: the content a text, a name or a path is of, or an
        // item's text
        hash: { type: 'keyword' },
        processor: { type: 'keyword' },
        version: { type: 'integer' },
        page: { type: 'integer' },
        // a record's: a text, a title or a tree, its hash, what it was made
        // from (its chunks too), and a title's name or a tree's member
        kind: { type: 'keyword' },
        record: { type: 'keyword' },
        fingerprint: { type: 'keyword' },
        member: { type: 'keyword' },
        chunk: { type: 'integer' },
        chunks: { type: 'integer' },
        // exact forms (phrases), Serbian and English stems, identifiers
        text: {
          type: 'text',
          analyzer: 'uh_fold',
          fields: {
            sr: { type: 'text', analyzer: 'uh_sr' },
            en: { type: 'text', analyzer: 'uh_en' },
            code: {
              type: 'text',
              analyzer: 'uh_code_index',
              search_analyzer: 'uh_code_search',
            },
          },
        },
      },
    },
  }) satisfies API.Indices_Create_RequestBody;

export const indexBody = () => bodyOf({ generation: GENERATION });

export const recordsIndexBody = () =>
  bodyOf({ generation: RECORDS_GENERATION, of: 'records' });
