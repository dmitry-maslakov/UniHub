import {
  TEXT_REFERENCED,
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
} from '@app/plugin-sdk';
import { MediaType, PluginName } from '@app/kernel';
import {
  aggregator,
  catalogOf,
  processor,
  unpacker,
} from '../../../test/discovered-plugins.js';
import { UsedTwiceError } from '../domain/errors.js';

const names = (plugins: { spec: { name: string } }[]) =>
  plugins.map((p) => p.spec.name);

describe('PluginCatalog', () => {
  const catalog = catalogOf({
    processors: [
      processor('pdf', ['.pdf', 'application/pdf']),
      processor('slides', ['.pptx', '.pdf']),
    ],
    unpackers: [
      unpacker('archives', ['.zip', 'application/zip']),
      unpacker('books', ['.epub']),
    ],
    aggregators: [
      aggregator('feed', [CONTENT_REFERENCED, CONTENT_UNREFERENCED]),
      aggregator('files', [TEXT_REFERENCED]),
    ],
  });

  it('finds the processors that take a file, with the entry each matched', () => {
    const mime = MediaType.parse('application/pdf');
    expect(
      catalog
        .processorsFor({ name: 'notes', mime })
        .map(({ processor, matched }) => [processor.spec.name, matched]),
    ).toEqual([['pdf', 'application/pdf']]);
    expect(
      catalog
        .processorsFor({ name: 'a.pdf', mime })
        .map(({ matched }) => matched),
    ).toEqual(['.pdf', '.pdf']);
  });

  it('finds the one unpacker that takes a file, with the entry it matched', () => {
    const zip = MediaType.parse('application/zip');
    const found = catalog.unpackerFor({ name: 'labs', mime: zip });

    expect([found?.unpacker.spec.name, found?.matched]).toEqual([
      'archives',
      'application/zip',
    ]);
    expect(catalog.unpackerFor({ name: 'a.pdf', mime: null })).toBeNull();
  });

  it("finds the unpacker by the file's extension first, whichever comes first", () => {
    const zip = MediaType.parse('application/zip');
    expect(
      catalog.unpackerFor({ name: 'book.epub', mime: zip })?.unpacker.spec.name,
    ).toBe('books');
  });

  it('finds the aggregators listening to a topic', () => {
    expect(names(catalog.aggregatorsFor(CONTENT_UNREFERENCED))).toEqual([
      'feed',
    ]);
    expect(names(catalog.aggregatorsFor(TEXT_REFERENCED))).toEqual(['files']);
  });

  it('finds plugins by name', () => {
    expect(catalog.processor(PluginName.parse('slides'))?.spec.name).toBe(
      'slides',
    );
    expect(catalog.aggregator(PluginName.parse('slides'))).toBeUndefined();
    expect(catalog.unpacker(PluginName.parse('archives'))).toBeDefined();
    expect(catalog.unpacker(PluginName.parse('pdf'))).toBeUndefined();
  });

  it('names the processors on, and none of the other kinds', () => {
    expect(catalog.processorNames).toEqual(['pdf', 'slides']);
    expect(
      catalogOf({ unpackers: [unpacker('archives', ['.zip'])] }).processorNames,
    ).toEqual([]);
  });

  it('stops the app on plugins that break the rules', () => {
    expect(() =>
      catalogOf({
        processors: [processor('text', ['.txt'])],
        aggregators: [aggregator('text', [TEXT_REFERENCED])],
      }),
    ).toThrow(UsedTwiceError);
  });
});
