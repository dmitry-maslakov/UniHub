import { FakeBus } from '../../../test/fake-bus.js';
import { CourseSlug, ListCoursesQuery } from '../../catalog/contracts.js';
import {
  HiddenCoursesOfQuery,
  HideCoursesCommand,
  UnhideCoursesCommand,
} from '../../connections/contracts.js';
import { courseOf, readableOn, topItem, userOf } from './access.fakes.js';
import { CourseShowing } from './course-showing.js';
import { NotReadableError } from './errors.js';

const slug = (s: string) => CourseSlug.parse(s);

// ana reads os, of two top items, and nothing else
function showing() {
  const bus = new FakeBus([
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        userOf(reader) === 'ana'
          ? [courseOf('os', [topItem('os-2025'), topItem('os-2026')], 'os-id')]
          : [],
    ],
    [HiddenCoursesOfQuery, () => []],
  ]);
  return { bus, showing: new CourseShowing(readableOn(bus), bus.commands) };
}

const tops = [
  { space: 'canvas', key: 'canvas.example/course:os-2025' },
  { space: 'canvas', key: 'canvas.example/course:os-2026' },
];

describe('CourseShowing', () => {
  it('hides every top item of a course, by its space and key', async () => {
    const { bus, showing: s } = showing();
    await s.hide('ana', slug('os'));
    expect(bus.sent.at(-1)).toEqual(new HideCoursesCommand('ana', tops));
  });

  it('shows them all again', async () => {
    const { bus, showing: s } = showing();
    await s.show('ana', slug('os'));
    expect(bus.sent.at(-1)).toEqual(new UnhideCoursesCommand('ana', tops));
  });

  it("hides or shows no course the user doesn't read", async () => {
    const { bus, showing: s } = showing();
    await expect(s.hide('bo', slug('os'))).rejects.toBeInstanceOf(
      NotReadableError,
    );
    await expect(s.show('ana', slug('net'))).rejects.toBeInstanceOf(
      NotReadableError,
    );
    expect(
      bus.sent.filter(
        (m) =>
          m instanceof HideCoursesCommand || m instanceof UnhideCoursesCommand,
      ),
    ).toEqual([]);
  });
});
