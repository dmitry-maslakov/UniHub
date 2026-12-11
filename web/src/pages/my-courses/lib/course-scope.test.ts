import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { extraCount, hiddenOf, isMine, shownOf, yearsOf } from './course-scope';

type Via = Schemas['SourceCourseResponse']['via'];

const course = (
  slug: string,
  name: string,
  vias: Via[],
  hidden = false,
): Schemas['CourseResponse'] => ({
  slug,
  name,
  sources: [],
  sourceCourses: vias.map((via, i) => ({
    id: `${slug}-${i}`,
    space: 'canvas',
    key: `${slug}:${i}`,
    title: name,
    url: null,
    year: null,
    connector: 'canvas',
    via,
  })),
  mode: hidden ? 'background' : 'main',
  defaultMode: 'main',
  modeSet: hidden,
  hidden,
});

const own = course('os', 'Operativni sistemi', ['own']);
const sub = course('net', 'Mreze', ['admin', 'group']);
const grant = course('given', 'Given', ['granted']);
const group = course('algo', 'Algoritmi', ['group']);
const empty = course('new', 'Nothing yet', []);
const hidden = course('old', 'Old', ['own'], true);
const all = [group, own, hidden, sub, grant, empty];

describe('isMine', () => {
  it('counts own, subscribed and given courses, and ones with no source yet', () => {
    expect([own, sub, grant, empty].every(isMine)).toBe(true);
  });

  it('leaves out what only another group of the user lets them read', () => {
    expect(isMine(group)).toBe(false);
  });
});

describe('the list', () => {
  it('shows the own courses by name, the hidden ones apart', () => {
    expect(shownOf(all, false).map((c) => c.slug)).toEqual([
      'given',
      'net',
      'new',
      'os',
    ]);
    expect(hiddenOf(all).map((c) => c.slug)).toEqual(['old']);
  });

  it('shows everything available when asked', () => {
    expect(shownOf(all, true).map((c) => c.slug)).toEqual([
      'algo',
      'given',
      'net',
      'new',
      'os',
    ]);
  });

  it('counts the courses asking would add, hidden ones not', () => {
    expect(extraCount(all)).toBe(1);
    expect(extraCount([own])).toBe(0);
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
