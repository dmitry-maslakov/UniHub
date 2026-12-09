import { topSlug } from '../../domain/values.js';
import { coursesOf } from './courses.read.js';

const top = (
  key: string,
  title: string,
  extra: Partial<Parameters<typeof coursesOf>[0][number]> = {},
) => ({
  itemId: `i-${key}`,
  space: 'canvas',
  key,
  title,
  url: null,
  connectorId: 'canvas',
  tier: 0,
  year: null,
  courseId: null,
  courseSlug: null,
  courseName: null,
  ...extra,
});

const os = {
  courseId: 'c-os',
  courseSlug: 'os',
  courseName: 'Operativni sistemi',
};

describe('coursesOf', () => {
  it('puts the top items an admin linked under their course, by year, those that span years last', () => {
    const [course] = coursesOf([
      top('b', 'OS (all years)', os),
      top('a', 'OS 2027', { ...os, year: 2027 }),
      top('c', 'OS 2026', { ...os, year: 2026 }),
    ]);

    expect(course).toMatchObject({
      id: 'c-os',
      slug: 'os',
      name: 'Operativni sistemi',
    });
    expect(course.tops.map(({ key }) => key)).toEqual(['c', 'a', 'b']);
  });

  it('makes any other top item a course of its own, by its slug and title', () => {
    expect(coursesOf([top('x', 'Networks')])).toEqual([
      {
        id: null,
        slug: topSlug('canvas', 'x'),
        name: 'Networks',
        tops: [expect.objectContaining({ key: 'x', year: null })],
      },
    ]);
  });

  it('orders courses by name, numbers as numbers, whatever their slug', () => {
    const names = coursesOf([
      top('a', 'Math 10'),
      top('b', 'Math 9'),
      top('c', 'algebra', {
        courseId: 'c',
        courseSlug: 'zz',
        courseName: 'Algebra',
      }),
    ]).map(({ name }) => name);

    expect(names).toEqual(['Algebra', 'Math 9', 'Math 10']);
  });
});
