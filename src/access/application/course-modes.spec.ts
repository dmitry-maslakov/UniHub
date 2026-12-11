import { FakeBus } from '../../../test/fake-bus.js';
import { CourseSlug, ListCoursesQuery } from '../../catalog/contracts.js';
import {
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  ResetCourseModeCommand,
  SetCourseModeCommand,
} from '../../connections/contracts.js';
import { courseOf, readableOn, topItem, userOf } from './access.fakes.js';
import { CourseModes } from './course-modes.js';
import { NothingToSetError, NotReadableError } from './errors.js';

const slug = (s: string) => CourseSlug.parse(s);

// ana reads os, of two top items, and empty, of none; nothing else
function modes() {
  const bus = new FakeBus([
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        userOf(reader) === 'ana'
          ? [
              courseOf('os', [topItem('os-2025'), topItem('os-2026')], 'os-id'),
              courseOf('empty', [], 'empty-id'),
            ]
          : [],
    ],
    [CoursePlacementsOfQuery, () => []],
    [CourseSettingsOfQuery, () => []],
  ]);
  return { bus, modes: new CourseModes(readableOn(bus), bus.commands) };
}

const tops = [
  { space: 'canvas', key: 'canvas.example/course:os-2025' },
  { space: 'canvas', key: 'canvas.example/course:os-2026' },
];

const writes = (bus: FakeBus) =>
  bus.sent.filter(
    (m) =>
      m instanceof SetCourseModeCommand || m instanceof ResetCourseModeCommand,
  );

describe('CourseModes', () => {
  it('sets every top item of a course, by its space and key', async () => {
    const { bus, modes: m } = modes();
    await m.set('ana', slug('os'), 'search');
    expect(writes(bus)).toEqual([
      new SetCourseModeCommand('ana', tops, 'search'),
    ]);
  });

  it('takes them all back to the default', async () => {
    const { bus, modes: m } = modes();
    await m.reset('ana', slug('os'));
    expect(writes(bus)).toEqual([new ResetCourseModeCommand('ana', tops)]);
  });

  it('refuses a mode for a course with no top item, setting nothing', async () => {
    const { bus, modes: m } = modes();
    await expect(m.set('ana', slug('empty'), 'main')).rejects.toBeInstanceOf(
      NothingToSetError,
    );
    expect(writes(bus)).toEqual([]);
  });

  it('hides as the background and shows again as the default, for the old clients', async () => {
    const { bus, modes: m } = modes();
    await m.hide('ana', slug('os'));
    await m.show('ana', slug('os'));
    await m.hide('ana', slug('empty'));
    expect(writes(bus)).toEqual([
      new SetCourseModeCommand('ana', tops, 'background'),
      new ResetCourseModeCommand('ana', tops),
      new SetCourseModeCommand('ana', [], 'background'),
    ]);
  });

  it("sets no course the user doesn't read", async () => {
    const { bus, modes: m } = modes();
    await expect(m.set('bo', slug('os'), 'main')).rejects.toBeInstanceOf(
      NotReadableError,
    );
    await expect(m.reset('ana', slug('net'))).rejects.toBeInstanceOf(
      NotReadableError,
    );
    await expect(m.hide('bo', slug('os'))).rejects.toBeInstanceOf(
      NotReadableError,
    );
    expect(writes(bus)).toEqual([]);
  });
});
