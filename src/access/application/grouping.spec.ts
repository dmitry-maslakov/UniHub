import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import { grouped, slugsOf, viaOf } from './grouping.js';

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
  tops: [top('os-2026', 0), top('os-wiki', 2, 'pmwiki')],
};
const net: CourseDto = {
  id: null,
  slug: 't~netnetnetnetnetn',
  name: 'Networks',
  tops: [top('net', 3, null)],
};

describe('grouped', () => {
  it('says how each top item is read, by its link: own, subscribed, group, or other', () => {
    expect([0, 1, 2, 3, 7].map(viaOf)).toEqual([
      'own',
      'subscribed',
      'group',
      'other',
      'other',
    ]);
    const [course] = grouped([os], []);
    expect(course.tops.map(({ via }) => via)).toEqual(['own', 'group']);
  });

  it('names the connectors a course comes from, each once, by name', () => {
    expect(
      grouped([{ ...os, tops: [...os.tops, top('os-2025', 0)] }, net], []).map(
        ({ sources }) => sources,
      ),
    ).toEqual([['canvas', 'pmwiki'], []]);
  });

  it('hides a course only when every top item of it is hidden, by space and key', () => {
    const hide = (...ids: string[]) =>
      ids.map((id) => ({ space: 'canvas', key: `k-${id}` }));
    expect(grouped([os], hide('os-2026'))[0].hidden).toBe(false);
    expect(grouped([os], hide('os-2026', 'os-wiki'))[0].hidden).toBe(true);
    // the same key in another space is another item
    expect(grouped([net], [{ space: 'p:1', key: 'k-net' }])[0].hidden).toBe(
      false,
    );
    expect(grouped([{ ...net, tops: [] }], [])[0].hidden).toBe(false);
  });
});

describe('slugsOf', () => {
  it("finds each top item's course by the item's id", () => {
    expect(slugsOf(grouped([os, net], []))).toEqual(
      new Map([
        ['os-2026', 'os'],
        ['os-wiki', 'os'],
        ['net', 't~netnetnetnetnetn'],
      ]),
    );
  });
});
