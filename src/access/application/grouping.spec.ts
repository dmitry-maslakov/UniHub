import type { CourseDto, TopItemDto } from '../../catalog/contracts.js';
import type {
  CoursePlacement,
  CourseSetting,
} from '../../connections/contracts.js';
import { grouped, MAX_STEPS, viaOf } from './grouping.js';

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
    const [course] = grouped([os], [], [], false);
    expect(course.tops.map(({ via }) => via)).toEqual(['own', 'group']);
  });

  it('names the connectors a course comes from, each once, by name', () => {
    expect(
      grouped(
        [{ ...os, tops: [...os.tops, top('os-2025', 0)] }, net],
        [],
        [],
        false,
      ).map(({ sources }) => sources),
    ).toEqual([['canvas', 'pmwiki'], []]);
  });

  it("puts what's own or granted on My courses, a group's and an admin's reading in the background", () => {
    expect(grouped([net], [], [], false)[0].mode).toBe('main');
    expect(grouped([wiki], [], [], false)[0].mode).toBe('background');
    expect(grouped([net], [], [], true)[0].mode).toBe('background');
    expect(
      grouped([{ ...net, tops: [top('net', 0)] }], [], [], true)[0].mode,
    ).toBe('main');
  });

  it("takes a course's mode as the highest of its top items', each set or by default", () => {
    // own (main) and a group's (background)
    expect(modes(grouped([os], [], [], false)[0])).toEqual({
      mode: 'main',
      defaultMode: 'main',
      modeSet: false,
      hidden: false,
    });
    // one set lower is outdone by the other's default
    expect(
      modes(grouped([os], set('search', 'os-2026'), [], false)[0]),
    ).toEqual({
      mode: 'search',
      defaultMode: 'main',
      modeSet: true,
      hidden: false,
    });
    expect(grouped([os], set('background', 'os-2026'), [], false)[0].mode).toBe(
      'background',
    );
    expect(grouped([os], set('search', 'os-wiki'), [], false)[0].mode).toBe(
      'main',
    );
  });

  it('lets a setting beat the default either way', () => {
    expect(grouped([wiki], set('main', 'wiki'), [], false)[0]).toMatchObject({
      mode: 'main',
      defaultMode: 'background',
      modeSet: true,
    });
    expect(grouped([net], set('search', 'net'), [], false)[0].mode).toBe(
      'search',
    );
    expect(
      grouped([os], set('background', 'os-2026', 'os-wiki'), [], false)[0],
    ).toMatchObject({ mode: 'background', modeSet: true, hidden: true });
  });

  it('keeps a course with no top items on My courses, set by nothing', () => {
    expect(modes(grouped([{ ...net, tops: [] }], [], [], false)[0])).toEqual({
      mode: 'main',
      defaultMode: 'main',
      modeSet: false,
      hidden: false,
    });
  });

  it('marks hidden only a course set to the background, not one there by default', () => {
    expect(grouped([wiki], [], [], false)[0].hidden).toBe(false);
    expect(
      grouped([wiki], set('background', 'wiki'), [], false)[0].hidden,
    ).toBe(true);
  });

  it('tells a top item by its space and key', () => {
    expect(
      grouped(
        [net],
        [{ space: 'p:1', key: 'k-net', mode: 'background' }],
        [],
        false,
      )[0],
    ).toMatchObject({ mode: 'main', modeSet: false });
  });
});

// a course of its own of one top item, read through tier 0 (own)
const alone = (id: string, title = id, tier = 0): CourseDto => ({
  id: null,
  slug: `t~${id}`,
  name: title,
  tops: [{ ...top(id, tier), title }],
});

const into = (
  id: string,
  target: { course: string } | { anchor: string },
  year: number | null = null,
): CoursePlacement => ({
  space: 'canvas',
  key: `k-${id}`,
  into:
    'course' in target
      ? { courseId: target.course }
      : { anchor: { space: 'canvas', key: `k-${target.anchor}` } },
  year,
});

// each course by slug, with its top items' ids and who placed each
const shape = (courses: ReturnType<typeof grouped>) =>
  courses.map(({ slug, tops }) => [
    slug,
    tops.map(({ itemId, placedBy }) => `${itemId}:${placedBy}`),
  ]);

describe('grouped, with placements', () => {
  const notes = alone('notes', 'Notes');
  const labs = alone('labs', 'Labs');

  it("puts a course of its own placed into an admin's course after the course's own, by year, and it's gone as a course", () => {
    const courses = grouped(
      [notes, os, labs],
      [],
      [
        into('notes', { course: 'os-id' }),
        into('labs', { course: 'os-id' }, 2025),
      ],
      false,
    );
    expect(shape(courses)).toEqual([
      ['os', ['os-2026:admin', 'os-wiki:admin', 'labs:you', 'notes:you']],
    ]);
    expect(courses[0].tops.map(({ year }) => year)).toEqual([
      null,
      null,
      2025,
      null,
    ]);
  });

  it('puts one placed by an anchor into the course the anchor is in, following it', () => {
    // labs' anchor is os-2026, in the admin's course
    expect(
      shape(
        grouped([os, labs], [], [into('labs', { anchor: 'os-2026' })], false),
      ),
    ).toEqual([['os', ['os-2026:admin', 'os-wiki:admin', 'labs:you']]]);
    // notes' anchor is a course of its own: notes is in it
    expect(
      shape(
        grouped([notes, labs], [], [into('notes', { anchor: 'labs' })], false),
      ),
    ).toEqual([['t~labs', ['labs:null', 'notes:you']]]);
    // and where labs is placed, notes follows
    expect(
      shape(
        grouped(
          [notes, os, labs],
          [],
          [
            into('notes', { anchor: 'labs' }),
            into('labs', { course: 'os-id' }),
          ],
          false,
        ),
      ),
    ).toEqual([
      ['os', ['os-2026:admin', 'os-wiki:admin', 'labs:you', 'notes:you']],
    ]);
  });

  it('keeps a top item an admin linked where the admin put it, its placement overridden', () => {
    const courses = grouped(
      [os, labs],
      [],
      [into('os-wiki', { anchor: 'labs' })],
      false,
    );
    expect(shape(courses)).toEqual([
      ['os', ['os-2026:admin', 'os-wiki:admin']],
      ['t~labs', ['labs:null']],
    ]);
    expect(courses[0].tops.map(({ overridden }) => overridden)).toEqual([
      false,
      true,
    ]);
  });

  it("leaves a course of its own where it was when its target isn't read", () => {
    expect(
      shape(
        grouped(
          [notes, labs],
          [],
          [
            into('notes', { course: 'not-read' }),
            into('labs', { anchor: 'not-read' }),
          ],
          false,
        ),
      ),
    ).toEqual([
      ['t~notes', ['notes:null']],
      ['t~labs', ['labs:null']],
    ]);
  });

  it('leaves each course of a cycle where it was, and what leads into it in the first of them', () => {
    const wiki2 = alone('wiki2', 'Wiki 2');
    expect(
      shape(
        grouped(
          [notes, labs, wiki2],
          [],
          [
            into('notes', { anchor: 'labs' }),
            into('labs', { anchor: 'notes' }),
            into('wiki2', { anchor: 'notes' }),
          ],
          false,
        ),
      ),
    ).toEqual([
      ['t~notes', ['notes:null', 'wiki2:you']],
      ['t~labs', ['labs:null']],
    ]);
  });

  it(`follows ${MAX_STEPS} anchors at most, cutting a longer chain where it's too long`, () => {
    // c0 into c1 into ... into the admin's course
    const chain = (length: number) =>
      Array.from({ length }, (_, i) => alone(`c${i}`));
    const placements = (length: number) =>
      Array.from({ length }, (_, i) =>
        i === length - 1
          ? into(`c${i}`, { course: 'os-id' })
          : into(`c${i}`, { anchor: `c${i + 1}` }),
      );
    const grouping = (length: number) =>
      grouped([os, ...chain(length)], [], placements(length), false);
    expect(grouping(MAX_STEPS + 1)).toHaveLength(1);
    expect(grouping(MAX_STEPS + 1)[0].tops).toHaveLength(
      os.tops.length + MAX_STEPS + 1,
    );

    // one more: c8 is where it's cut, a course of its own with those
    // before it; the last is in the admin's course still
    const [inOs, cut] = grouping(MAX_STEPS + 2);
    expect(inOs.tops.map(({ itemId }) => itemId)).toEqual([
      'os-2026',
      'os-wiki',
      `c${MAX_STEPS + 1}`,
    ]);
    expect(cut.slug).toBe(`t~c${MAX_STEPS}`);
    expect(cut.tops.map(({ itemId, cut }) => [itemId, cut])).toEqual([
      [`c${MAX_STEPS}`, 'too-deep'],
      ...Array.from({ length: MAX_STEPS }, (_, i) => [`c${i}`, 'too-deep']),
    ]);
  });

  it('leaves each top item of a cycle a course of its own, whichever is met first', () => {
    const [c0, c1, c2] = ['c0', 'c1', 'c2'].map((id) => alone(id));
    // c1 into c2 into c0 into c1, and c2 met first: the cycle's each a
    // course of its own, whichever way in
    const placements = [
      into('c0', { anchor: 'c1' }),
      into('c1', { anchor: 'c2' }),
      into('c2', { anchor: 'c0' }),
    ];
    for (const order of [
      [c0, c1, c2],
      [c2, c1, c0],
    ])
      expect(
        grouped(order, [], placements, false).map(({ tops }) =>
          tops.map(({ placedBy, cut }) => [placedBy, cut]),
        ),
      ).toEqual([[[null, 'cycle']], [[null, 'cycle']], [[null, 'cycle']]]);
  });

  it("counts a guest in its host's mode and sources, and its own setting", () => {
    // the wiki is a group's, in the background; notes is the user's own
    const courses = grouped(
      [notes, wiki],
      set('search', 'notes'),
      [into('notes', { anchor: 'wiki' })],
      false,
    );
    expect(courses).toHaveLength(1);
    expect(courses[0]).toMatchObject({
      slug: 't~wikiwikiwikiwiki',
      sources: ['canvas', 'pmwiki'],
      mode: 'search',
      defaultMode: 'main',
    });
  });

  it("says the course set, or hidden, by its own top items' settings alone", () => {
    // the guest set: the host's mode, never the host set
    const guestSet = grouped(
      [notes, wiki],
      set('background', 'notes'),
      [into('notes', { anchor: 'wiki' })],
      false,
    )[0];
    expect(guestSet).toMatchObject({
      mode: 'background',
      modeSet: false,
      hidden: false,
    });
    const hostSet = grouped(
      [notes, wiki],
      set('background', 'notes', 'wiki'),
      [into('notes', { anchor: 'wiki' })],
      false,
    )[0];
    expect(hostSet).toMatchObject({ modeSet: true, hidden: true });
  });
});
