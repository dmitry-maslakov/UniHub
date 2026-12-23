import type { CourseDto } from '../../catalog/contracts.js';
import type {
  CoursePlacement,
  CourseSetting,
} from '../../connections/contracts.js';
import { grouped, MAX_STEPS } from './grouping.js';

// a course of its own of one top item, read through `tier` (0 own, 1 a
// group's, 2 as an admin)
const alone = (id: string, tier = 0, connectorId = 'canvas'): CourseDto => ({
  slug: `t~${id}`,
  name: id,
  tops: [
    {
      itemId: id,
      space: 'canvas',
      key: `k-${id}`,
      title: id,
      url: null,
      connectorId,
      tier,
    },
  ],
});

const into = (
  id: string,
  anchor: string,
  year: number | null = null,
): CoursePlacement => ({
  space: 'canvas',
  key: `k-${id}`,
  into: { space: 'canvas', key: `k-${anchor}` },
  year,
});

const set = (mode: CourseSetting['mode'], ...ids: string[]): CourseSetting[] =>
  ids.map((id) => ({ space: 'canvas', key: `k-${id}`, mode }));

// each course by slug, with its top items' ids and who placed each
const shape = (courses: ReturnType<typeof grouped>) =>
  courses.map(({ slug, tops }) => [
    slug,
    tops.map(({ itemId, placedBy }) => `${itemId}:${placedBy}`),
  ]);

const notes = alone('notes');
const labs = alone('labs');
const wiki = alone('wiki', 1, 'pmwiki');

describe('grouped', () => {
  it("puts what's own on My courses, a group's and an admin's reading in the background, a setting beating either", () => {
    const [own, group, admin] = grouped([notes, wiki, alone('net', 2)], [], []);
    expect([own, group, admin].map(({ tops }) => tops[0].via)).toEqual([
      'own',
      'group',
      'admin',
    ]);
    expect([own, group, admin].map(({ mode }) => mode)).toEqual([
      'main',
      'background',
      'background',
    ]);
    expect(grouped([wiki], set('main', 'wiki'), [])[0]).toMatchObject({
      mode: 'main',
      defaultMode: 'background',
      modeSet: true,
    });
  });

  it('puts one placed into the course its anchor ends up in, after its own, for its year', () => {
    const courses = grouped(
      [notes, labs, wiki],
      [],
      [into('notes', 'labs', 2026), into('labs', 'wiki')],
    );
    expect(shape(courses)).toEqual([
      ['t~wiki', ['wiki:null', 'notes:you', 'labs:you']],
    ]);
    expect(courses[0].tops.map(({ year }) => year)).toEqual([null, 2026, null]);
  });

  it("leaves a course of its own where it was when its anchor isn't read", () => {
    expect(shape(grouped([notes], [], [into('notes', 'gone')]))).toEqual([
      ['t~notes', ['notes:null']],
    ]);
  });

  it('leaves each course of a cycle where it was, and what leads into it in the first of them', () => {
    const courses = grouped(
      [notes, labs, wiki],
      [],
      [into('notes', 'labs'), into('labs', 'notes'), into('wiki', 'notes')],
    );
    expect(shape(courses)).toEqual([
      ['t~notes', ['notes:null', 'wiki:you']],
      ['t~labs', ['labs:null']],
    ]);
    expect(courses[1].tops[0].cut).toBe('cycle');
  });

  it(`follows ${MAX_STEPS} anchors at most, cutting a longer chain where it's too long`, () => {
    const ids = Array.from({ length: MAX_STEPS + 2 }, (_, i) => `c${i}`);
    const [cut, last] = grouped(
      ids.map((id) => alone(id)),
      [],
      ids.slice(0, -1).map((id, i) => into(id, ids[i + 1])),
    );
    expect(cut.slug).toBe(`t~c${MAX_STEPS}`);
    expect(cut.tops.every(({ cut }) => cut === 'too-deep')).toBe(true);
    expect(last.tops.map(({ itemId }) => itemId)).toEqual([
      `c${MAX_STEPS + 1}`,
    ]);
  });

  it("counts a guest in its host's mode and sources, never as the host set", () => {
    const [course] = grouped([notes, wiki], set('search', 'notes'), [
      into('notes', 'wiki'),
    ]);
    expect(course).toMatchObject({
      sources: ['canvas', 'pmwiki'],
      mode: 'search',
      defaultMode: 'main',
      modeSet: false,
    });
  });
});
