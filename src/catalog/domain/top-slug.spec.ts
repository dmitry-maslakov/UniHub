import { CourseSlug } from './values.js';
import { topSlug } from './top-slug.js';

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
