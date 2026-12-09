import { FakeBus } from '../../../test/fake-bus.js';
import {
  FindCourseQuery,
  ListHubCoursesQuery,
  ListLinkableTopItemsQuery,
  UnknownCourseError,
  type HubCourseDto,
  type LinkableTopItemDto,
} from '../../catalog/contracts.js';
import {
  CountCourseReadersQuery,
  ListCourseReadersQuery,
} from '../../identity/contracts.js';
import { HubCourses, nameHas } from './hub-courses.js';

const courses: HubCourseDto[] = [
  {
    id: 'os-id',
    slug: 'os',
    name: 'Operativni sistemi',
    links: [
      {
        space: 'canvas',
        key: 'canvas.example/course:1388',
        year: 2026,
        title: 'OS 2026',
        connectorId: 'canvas',
      },
    ],
  },
  { id: 'ar-id', slug: 'ar', name: 'Arhitektura računara', links: [] },
];

const top = (
  key: string,
  title: string,
  course: LinkableTopItemDto['course'] = null,
): LinkableTopItemDto => ({
  space: 'pmwiki',
  key,
  title,
  connectorId: 'pmwiki',
  course,
});

function hub(linkable: LinkableTopItemDto[] = [], known = ['os-id', 'ar-id']) {
  const queries = new FakeBus([
    [ListHubCoursesQuery, () => courses],
    [ListLinkableTopItemsQuery, () => linkable],
    [CountCourseReadersQuery, () => new Map([['os-id', 3]])],
    [ListCourseReadersQuery, () => [{ userId: 'ana' }]],
    [
      FindCourseQuery,
      ({ by }: FindCourseQuery) =>
        known.includes(by.id) ? { id: by.id, slug: 'x', name: 'x' } : null,
    ],
  ]);
  return new HubCourses(queries.queries);
}

describe('HubCourses', () => {
  it('lists the courses by name, each with its links and how many read it', async () => {
    const listed = await hub().list();
    expect(listed.map(({ slug, readers }) => [slug, readers])).toEqual([
      ['ar', 0],
      ['os', 3],
    ]);
    expect(listed[1].links).toEqual(courses[0].links);
  });

  it("lists a course's readers, and refuses a course there isn't", async () => {
    expect(await hub().readers('os-id')).toEqual([{ userId: 'ana' }]);
    await expect(hub().readers('nope')).rejects.toBeInstanceOf(
      UnknownCourseError,
    );
  });

  it('pages the top items to link by title, those whose title has the words', async () => {
    const all = [
      top('b', 'Baze podataka'),
      top('a', 'Arhitektura računara 2'),
      top('c', 'Arhitektura računara 10', {
        id: 'ar-id',
        slug: 'ar',
        name: 'AR',
      }),
    ];
    expect(await hub(all).linkable({ offset: 0, limit: 1 })).toEqual({
      total: 3,
      topItems: [all[1]],
    });
    expect(
      await hub(all).linkable({ q: 'RACUNARA', offset: 0, limit: 10 }),
    ).toEqual({ total: 2, topItems: [all[1], all[2]] });
  });
});

describe('nameHas', () => {
  it('matches every word, in any case, with or without diacritics, đ as d', () => {
    expect(nameHas('Arhitektura računara', 'racunara ARH')).toBe(true);
    expect(nameHas('Građevina', 'gradevina')).toBe(true);
    expect(nameHas('Baze podataka', 'baze mreže')).toBe(false);
    expect(nameHas('anything', '  ')).toBe(true);
  });
});
