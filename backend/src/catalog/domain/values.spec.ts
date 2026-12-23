import { createHash } from 'node:crypto';
import { AcademicYear, topSlug } from './values.js';

describe('topSlug', () => {
  it('is t~ and 16 letters of base32, the same for the same space and key', () => {
    const slug = topSlug('canvas', 'canvas.ftn/course:101');
    expect(slug).toMatch(/^t~[a-z2-7]{16}$/);
    expect(topSlug('canvas', 'canvas.ftn/course:101')).toBe(slug);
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

describe('AcademicYear', () => {
  it('is a whole year, a plausible one', () => {
    expect(AcademicYear.parse(2026)).toBe(2026);
    for (const bad of [1900, 3000, 2026.5, Number.NaN])
      expect(AcademicYear.safeParse(bad).success).toBe(false);
  });
});
