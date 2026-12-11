import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import type { CourseSetting } from '../../connections/contracts.js';
import { grouped, viaOf } from './grouping.js';

const top = (
  itemId: string,
  tier: number,
  connectorId: string | null = 'canvas',
): TopItemDto => ({
  itemId,
  space: 'canvas',
  key: `k-${itemId}`,
  title: itemId,
  url: null,
  connectorId,
  tier,
  year: null,
});

const os: CourseDto = {
  id: 'os-id',
  slug: 'os',
  name: 'OS',
  tops: [top('os-2026', 0), top('os-wiki', 1, 'pmwiki')],
};
const net: CourseDto = {
  id: null,
  slug: 't~netnetnetnetnetn',
  name: 'Networks',
  tops: [top('net', 2, null)],
};
const wiki: CourseDto = {
  id: null,
  slug: 't~wikiwikiwikiwiki',
  name: 'Wiki',
  tops: [top('wiki', 1, 'pmwiki')],
};

const set = (mode: CourseSetting['mode'], ...ids: string[]): CourseSetting[] =>
  ids.map((id) => ({ space: 'canvas', key: `k-${id}`, mode }));

const modes = (course: ReturnType<typeof grouped>[number]) => ({
  mode: course.mode,
  defaultMode: course.defaultMode,
  modeSet: course.modeSet,
  hidden: course.hidden,
});

describe('grouped', () => {
  it("says how each top item is read, by its link: own, a group's, granted, or as an admin", () => {
    expect([0, 1, 2, 7].map((tier) => viaOf(tier, false))).toEqual([
      'own',
      'group',
      'granted',
      'granted',
    ]);
    expect([0, 1, 2].map((tier) => viaOf(tier, true))).toEqual([
      'own',
      'group',
      'admin',
    ]);
    const [course] = grouped([os], [], false);
    expect(course.tops.map(({ via }) => via)).toEqual(['own', 'group']);
  });

  it('names the connectors a course comes from, each once, by name', () => {
    expect(
      grouped(
        [{ ...os, tops: [...os.tops, top('os-2025', 0)] }, net],
        [],
        false,
      ).map(({ sources }) => sources),
    ).toEqual([['canvas', 'pmwiki'], []]);
  });

  it("puts what's own or granted on My courses, a group's and an admin's reading in the background", () => {
    expect(grouped([net], [], false)[0].mode).toBe('main');
    expect(grouped([wiki], [], false)[0].mode).toBe('background');
    expect(grouped([net], [], true)[0].mode).toBe('background');
    expect(grouped([{ ...net, tops: [top('net', 0)] }], [], true)[0].mode).toBe(
      'main',
    );
  });

  it("takes a course's mode as the highest of its top items', each set or by default", () => {
    // own (main) and a group's (background)
    expect(modes(grouped([os], [], false)[0])).toEqual({
      mode: 'main',
      defaultMode: 'main',
      modeSet: false,
      hidden: false,
    });
    // one set lower is outdone by the other's default
    expect(modes(grouped([os], set('search', 'os-2026'), false)[0])).toEqual({
      mode: 'search',
      defaultMode: 'main',
      modeSet: true,
      hidden: false,
    });
    expect(grouped([os], set('background', 'os-2026'), false)[0].mode).toBe(
      'background',
    );
    expect(grouped([os], set('search', 'os-wiki'), false)[0].mode).toBe('main');
  });

  it('lets a setting beat the default either way', () => {
    expect(grouped([wiki], set('main', 'wiki'), false)[0]).toMatchObject({
      mode: 'main',
      defaultMode: 'background',
      modeSet: true,
    });
    expect(grouped([net], set('search', 'net'), false)[0].mode).toBe('search');
    expect(
      grouped([os], set('background', 'os-2026', 'os-wiki'), false)[0],
    ).toMatchObject({ mode: 'background', modeSet: true, hidden: true });
  });

  it('keeps a course with no top items on My courses, set by nothing', () => {
    expect(modes(grouped([{ ...net, tops: [] }], [], false)[0])).toEqual({
      mode: 'main',
      defaultMode: 'main',
      modeSet: false,
      hidden: false,
    });
  });

  it('marks hidden only a course set to the background, not one there by default', () => {
    expect(grouped([wiki], [], false)[0].hidden).toBe(false);
    expect(grouped([wiki], set('background', 'wiki'), false)[0].hidden).toBe(
      true,
    );
  });

  it('tells a top item by its space and key', () => {
    expect(
      grouped(
        [net],
        [{ space: 'p:1', key: 'k-net', mode: 'background' }],
        false,
      )[0],
    ).toMatchObject({ mode: 'main', modeSet: false });
  });
});
