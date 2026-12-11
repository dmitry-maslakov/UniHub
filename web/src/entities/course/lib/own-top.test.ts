import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { ownTopOf } from './own-top';

type Source = Schemas['SourceCourseResponse'];

const source = (id: string, placedBy: Source['placedBy']): Source => ({
  id,
  space: 'git',
  key: id,
  title: id,
  url: null,
  year: null,
  connector: 'git',
  via: 'own',
  placedBy,
  overridden: false,
});
const course = (...sourceCourses: Source[]): Schemas['CourseResponse'] => ({
  slug: 'c',
  name: 'C',
  sources: ['git'],
  sourceCourses,
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
});

describe('ownTopOf', () => {
  it('finds the top item a course of its own is, with others placed in it or not', () => {
    expect(ownTopOf(course(source('a', null)))?.id).toBe('a');
    expect(ownTopOf(course(source('a', null), source('b', 'you')))?.id).toBe(
      'a',
    );
  });

  it("has none for an admin's course", () => {
    expect(ownTopOf(course(source('a', 'admin')))).toBeUndefined();
    expect(
      ownTopOf(course(source('a', 'admin'), source('b', 'you'))),
    ).toBeUndefined();
    expect(ownTopOf(course())).toBeUndefined();
  });
});
