import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { byMode, sectionToShow, yearsOf } from './course-scope';

type Mode = Schemas['CourseResponse']['mode'];

const course = (
  slug: string,
  name: string,
  mode: Mode,
): Schemas['CourseResponse'] => ({
  slug,
  name,
  sources: [],
  sourceCourses: [],
  mode,
  defaultMode: mode,
  modeSet: false,
  hidden: false,
});

const os = course('os', 'Operativni sistemi', 'main');
const given = course('given', 'Given', 'main');
const net = course('net', 'Mreze', 'search');
const algo = course('algo', 'Algoritmi', 'background');
const old = course('old', 'Baze', 'background');
const slugs = (courses: readonly { slug: string }[]) =>
  courses.map(({ slug }) => slug);

describe('byMode', () => {
  it('parts the courses by mode, each by name', () => {
    const modes = byMode([old, os, net, algo, given]);
    expect(slugs(modes.main)).toEqual(['given', 'os']);
    expect(slugs(modes.search)).toEqual(['net']);
    expect(slugs(modes.background)).toEqual(['algo', 'old']);
  });

  it('gives empty lists for modes nobody keeps', () => {
    expect(byMode([os])).toEqual({ main: [os], search: [], background: [] });
  });
});

describe('sectionToShow', () => {
  it('points to the background first, then search only', () => {
    expect(sectionToShow(byMode([net, algo]))).toBe('background');
    expect(sectionToShow(byMode([net]))).toBe('search');
    expect(sectionToShow(byMode([os]))).toBeNull();
  });
});

describe('yearsOf', () => {
  it('lists the distinct years, oldest first', () => {
    expect(
      yearsOf([{ year: 2026 }, { year: null }, { year: 2025 }, { year: 2026 }]),
    ).toBe('2025 · 2026');
    expect(yearsOf([])).toBe('');
  });
});
