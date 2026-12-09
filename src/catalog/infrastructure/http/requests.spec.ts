import { courseLink, newCourse } from './requests.js';

// what the bodies add to their values (values.spec): their shape and their
// defaults
describe('admin requests', () => {
  it('make a course of a slug and a name, both of them', () => {
    expect(
      newCourse.parse({ slug: 'admin-os', name: 'Operativni sistemi' }),
    ).toEqual({ slug: 'admin-os', name: 'Operativni sistemi' });
    for (const bad of [{ slug: 'ok' }, { name: 'x' }])
      expect(newCourse.safeParse(bad).success).toBe(false);
  });

  it('link a top item, by its space and key, to a course for a year, or for none', () => {
    const top = { space: 'canvas', key: 'canvas.example/course:1' };
    expect(courseLink.parse({ ...top, course: 'os', year: 2026 })).toEqual({
      ...top,
      course: 'os',
      year: 2026,
    });
    // no year: one that spans years
    expect(courseLink.parse({ ...top, course: 'os' })).toEqual({
      ...top,
      course: 'os',
      year: null,
    });
    expect(courseLink.safeParse({ ...top, year: 2026 }).success).toBe(false);
    expect(
      courseLink.safeParse({ course: 'os', space: 'canvas' }).success,
    ).toBe(false);
  });
});
