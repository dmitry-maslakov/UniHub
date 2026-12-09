import { createHash } from 'node:crypto';
import {
  AcademicYear,
  CourseName,
  CourseSlug,
  Slug,
  TopItemKey,
  topSlug,
} from './values.js';

describe('Slug', () => {
  it('is lower case, digits and single dashes', () => {
    for (const ok of ['os', 'os-2', 'operating-systems'])
      expect(Slug.parse(ok)).toBe(ok);
    for (const bad of ['', 'Not A Slug', 'os_', '-os', 'os-', 'a--r', 'ä'])
      expect(Slug.safeParse(bad).success).toBe(false);
  });
});

describe('topSlug', () => {
  it('is t~ and 16 letters of base32, the same for the same space and key', () => {
    const slug = topSlug('canvas', 'canvas.ftn/course:101');
    expect(slug).toMatch(/^t~[a-z2-7]{16}$/);
    expect(topSlug('canvas', 'canvas.ftn/course:101')).toBe(slug);
    expect(CourseSlug.safeParse(slug).success).toBe(true);
    // an admin's slug is never one
    expect(Slug.safeParse(slug).success).toBe(false);
  });

  it('tells spaces and keys apart, the boundary between them too', () => {
    const slugs = [
      ['canvas', 'a'],
      ['canvas', 'b'],
      ['p:1', 'a'],
      ['ab', 'c'],
      ['a', 'bc'],
    ].map(([space, key]) => topSlug(space, key));
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("is base32 of the sha256's first ten bytes", () => {
    // checked against a base32 written out bit by bit
    const digest = createHash('sha256').update('s\0k').digest();
    const bits = [...digest.subarray(0, 10)]
      .map((b) => b.toString(2).padStart(8, '0'))
      .join('');
    const letters = bits
      .match(/.{5}/g)!
      .map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(b, 2)])
      .join('');
    expect(topSlug('s', 'k')).toBe(`t~${letters}`);
  });
});

describe('CourseSlug', () => {
  it("is an admin's slug or a top item's", () => {
    for (const ok of ['os', 'os-2', 't~abcdefghijklmnop'])
      expect(CourseSlug.safeParse(ok).success).toBe(true);
    for (const bad of [
      '',
      'Os',
      't~',
      't~abc',
      't~ABCDEFGHIJKLMNOP',
      't~abcdefghijklmno1',
      'canvas~101',
    ])
      expect(CourseSlug.safeParse(bad).success).toBe(false);
  });
});

describe('TopItemKey', () => {
  it('is a space and a key, neither blank nor with a NUL', () => {
    expect(TopItemKey.parse({ space: 'git', key: 'github.com/a/b' })).toEqual({
      space: 'git',
      key: 'github.com/a/b',
    });
    for (const bad of [
      { space: '', key: 'k' },
      { space: 's', key: '' },
      { space: 's', key: 'a\u0000b' },
    ])
      expect(TopItemKey.safeParse(bad).success).toBe(false);
  });
});

describe('CourseName', () => {
  it('is trimmed and never blank', () => {
    expect(CourseName.parse('  Operativni sistemi ')).toBe(
      'Operativni sistemi',
    );
    // a NUL postgres refuses: a 400, not a 500 from the insert
    for (const bad of ['', '   ', 'a\u0000b'])
      expect(CourseName.safeParse(bad).success).toBe(false);
  });
});

describe('AcademicYear', () => {
  it('is a whole year, a plausible one', () => {
    expect(AcademicYear.parse(2026)).toBe(2026);
    for (const bad of [1900, 3000, 2026.5, Number.NaN])
      expect(AcademicYear.safeParse(bad).success).toBe(false);
  });
});
