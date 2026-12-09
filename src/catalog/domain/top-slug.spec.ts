import { CourseSlug } from './values.js';
import { createHash } from 'node:crypto';
import { topSlug, topSlugDigest } from './top-slug.js';

describe('topSlug', () => {
  it('is the same for the same item, and a slug a reader can name', () => {
    const slug = topSlug('canvas', 'canvas.example/course:1');
    expect(slug).toBe(topSlug('canvas', 'canvas.example/course:1'));
    expect(slug).toMatch(/^t~[a-z2-7]{16}$/);
    expect(CourseSlug.safeParse(slug).success).toBe(true);
  });

  it('differs by space and by key, with no join of the two mistaken', () => {
    expect(topSlug('a', 'bc')).not.toBe(topSlug('ab', 'c'));
    expect(topSlug('p:1', 'x')).not.toBe(topSlug('p:2', 'x'));
  });
});

describe('topSlugDigest', () => {
  it("gives back the start of the item's sha256 its slug was made of", () => {
    const sha = createHash('sha256').update('canvas\0course:1').digest('hex');
    expect(topSlugDigest(topSlug('canvas', 'course:1'))).toBe(sha.slice(0, 20));
  });

  it('is null for what no top item is named by', () => {
    expect(topSlugDigest('algebra')).toBeNull();
    expect(topSlugDigest('t~short')).toBeNull();
    expect(topSlugDigest('t~0000000000000000')).toBeNull();
  });
});
