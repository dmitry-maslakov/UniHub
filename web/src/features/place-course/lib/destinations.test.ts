import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { courseHolding, destinationsFor } from './destinations';

type Source = Schemas['SourceCourseResponse'];

const source = (
  id: string,
  connector: string,
  placedBy: Source['placedBy'] = null,
): Source => ({
  id,
  space: connector,
  key: id,
  title: id,
  url: null,
  year: null,
  connector,
  via: 'own',
  placedBy,
  overridden: false,
});
const course = (
  slug: string,
  name: string,
  sourceCourses: Source[],
): Schemas['CourseResponse'] => ({
  slug,
  name,
  sources: [],
  sourceCourses,
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
});

const wiki = course('t~wiki', 'Wiki OS', [source('wiki', 'pmwiki')]);
const os = course('os', 'Operativni sistemi', [
  source('canvas', 'canvas', 'admin'),
  source('notes', 'uploads', 'you'),
]);
const nets = course('t~nets', 'Računarske mreže', [source('nets', 'git')]);
const algebra = course('t~alg', 'Algebra', [source('alg', 'git')]);
const uploads = course('t~mine', 'My notes', [source('mine', 'uploads')]);
const courses = [wiki, os, nets, algebra, uploads];

describe('destinationsFor', () => {
  it('offers every course but its own and a folder of uploads alone, by name', () => {
    expect(courseHolding(courses, 'notes')).toBe(os);
    expect(destinationsFor(courses, 'wiki')).toEqual({
      suggested: null,
      others: [
        { slug: 't~alg', name: 'Algebra' },
        { slug: 'os', name: 'Operativni sistemi' },
        { slug: 't~nets', name: 'Računarske mreže' },
      ],
    });
    // one placed already leaves the course it's in out
    expect(
      destinationsFor(courses, 'notes').others.map(({ slug }) => slug),
    ).toEqual(['t~alg', 't~nets', 't~wiki']);
  });

  it('puts the suggested course first, apart, only when it is offered', () => {
    expect(destinationsFor(courses, 'wiki', { slug: 'os' })).toEqual({
      suggested: { slug: 'os', name: 'Operativni sistemi' },
      others: [
        { slug: 't~alg', name: 'Algebra' },
        { slug: 't~nets', name: 'Računarske mreže' },
      ],
    });
    expect(destinationsFor(courses, 'wiki', { slug: 'gone' }).suggested).toBe(
      null,
    );
    expect(destinationsFor(courses, 'notes', { slug: 'os' }).suggested).toBe(
      null,
    );
  });
});
