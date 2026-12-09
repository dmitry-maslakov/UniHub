import {
  TEXT_REFERENCED,
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
} from '@app/plugin-sdk';
import {
  Instance,
  InvalidValueError,
  MediaType,
  NO_INSTANCE,
  PluginName,
  PortalId,
} from '@app/kernel';
import {
  aggregator,
  catalogOf,
  poll,
  processor,
  push,
  unpacker,
} from '../../../test/discovered-plugins.js';
import { PortalHasTwoWritersError } from '../domain/errors.js';

const names = (plugins: { spec: { name: string } }[]) =>
  plugins.map((p) => p.spec.name);

describe('PluginCatalog', () => {
  const catalog = catalogOf({
    polls: [poll('moodle')],
    pushes: [push('teams', { run: async () => {} })],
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

  it('finds plugins by name and poll connectors by portal', () => {
    expect(catalog.processor(PluginName.parse('slides'))?.spec.name).toBe(
      'slides',
    );
    expect(catalog.aggregator(PluginName.parse('slides'))).toBeUndefined();
    expect(catalog.unpacker(PluginName.parse('archives'))).toBeDefined();
    expect(catalog.unpacker(PluginName.parse('pdf'))).toBeUndefined();
    expect(catalog.pollConnector(PortalId.parse('moodle'))).toBeDefined();
    expect(catalog.pollConnector(PortalId.parse('teams'))).toBeUndefined();
  });

  it('names the processors on, and none of the other kinds', () => {
    expect(catalog.processorNames).toEqual(['pdf', 'slides']);
    expect(
      catalogOf({ unpackers: [unpacker('archives', ['.zip'])] }).processorNames,
    ).toEqual([]);
  });

  it('finds the connector that links accounts of a portal by a mode', () => {
    const identifies = {
      poll: async () => {},
      identify: async () => ({ id: '7', expiresAt: null }),
    };
    const links = catalogOf({
      polls: [poll('canvas', identifies, ['token']), poll('moodle')],
      pushes: [
        push('teams', { ...identifies, run: async () => {} }, ['token']),
      ],
    });
    const portal = (id: string) => PortalId.parse(id);

    expect(links.linker(portal('canvas'))).toBe(identifies);
    expect(links.linker(portal('teams'))).not.toBeNull();
    // one that names no links, and a portal no connector here serves
    expect(links.linker(portal('moodle'))).toBeNull();
    expect(links.linker(portal('elsewhere'))).toBeNull();
  });

  it('tells a portal served over gRPC from one served here or by nothing', () => {
    const served = catalogOf({ polls: [poll('moodle')] }, ['catalog']);
    const portal = (id: string) => PortalId.parse(id);

    expect(served.external(portal('catalog'))).toBe(true);
    expect(served.external(portal('moodle'))).toBe(false);
    expect(served.external(portal('elsewhere'))).toBe(false);
  });

  it('tells a portal that sends its catalog from the others', () => {
    const served = catalogOf(
      { polls: [poll('moodle'), poll('site', undefined, [], false, true)] },
      ['catalog'],
    );
    const portal = (id: string) => PortalId.parse(id);

    expect(served.publishes(portal('catalog'))).toBe(true);
    expect(served.publishes(portal('site'))).toBe(true);
    expect(served.publishes(portal('moodle'))).toBe(false);
    expect(served.publishes(portal('elsewhere'))).toBe(false);
  });

  it("knows which portals are a site per school, and the site each one's settings read", () => {
    const sited = (url: string | null) => ({
      poll: async () => {},
      identify: async () => ({ id: '7', expiresAt: null }),
      configuredInstance: () => url as Instance | null,
    });
    const sites = catalogOf({
      polls: [
        poll('canvas', sited('https://Canvas.example.edu/'), ['token'], true),
        poll('lms', sited(null), ['token'], true),
        poll('moodle'),
      ],
    });
    const portal = (id: string) => PortalId.parse(id);

    expect(sites.hasInstances(portal('canvas'))).toBe(true);
    expect(sites.hasInstances(portal('moodle'))).toBe(false);
    expect(sites.hasInstances(portal('elsewhere'))).toBe(false);
    expect(sites.configuredInstance(portal('canvas'))).toBe(
      'https://canvas.example.edu',
    );
    for (const none of ['lms', 'moodle', 'elsewhere'])
      expect(sites.configuredInstance(portal(none))).toBe(NO_INSTANCE);
    expect(sites.configuredInstances).toEqual([
      { portal: 'canvas', instance: 'https://canvas.example.edu' },
    ]);
    // a site its settings name that is none stops the app at start
    expect(() =>
      catalogOf({
        polls: [poll('canvas', sited('http://10.0.0.1'), ['token'], true)],
      }),
    ).toThrow(InvalidValueError);
  });

  it('stops the app on plugins that break the rules', () => {
    expect(() => catalogOf({ polls: [poll('moodle')] }, ['moodle'])).toThrow(
      PortalHasTwoWritersError,
    );
  });
});
