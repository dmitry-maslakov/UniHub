import { FakeBus } from '../../../test/fake-bus.js';
import {
  AcademicYear,
  Slug,
  LinkOwnTopItemCommand,
  ListCoursesQuery,
} from '../../catalog/contracts.js';
import { CourseSettingsOfQuery } from '../../connections/contracts.js';
import { courseOf, readableOn, topItem, userOf } from './access.fakes.js';
import { NotReadableError } from './errors.js';
import {
  ShowOwnTopItemCommand,
  ShowOwnTopItemHandler,
} from './own-top-items.js';

const slug = (s: string) => Slug.parse(s);

// ana reads os, an admin's course, and her own folder, a course of its own
function setup() {
  const bus = new FakeBus([
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        userOf(reader) === 'ana'
          ? [
              courseOf('os', [topItem('os-2026')], 'os-id'),
              // a top item no course links, its own
              courseOf('notes', [topItem('notes')]),
            ]
          : [],
    ],
    [CourseSettingsOfQuery, () => []],
    [LinkOwnTopItemCommand, () => undefined],
  ]);
  return {
    bus,
    handler: new ShowOwnTopItemHandler(readableOn(bus), bus.commands),
  };
}

describe('ShowOwnTopItemHandler', () => {
  it("shows the user's own top item in a course they read", async () => {
    const { bus, handler } = setup();
    const year = AcademicYear.parse(2026);
    await handler.execute(
      new ShowOwnTopItemCommand('ana', 'folder', slug('os'), year),
    );
    expect(bus.sent.at(-1)).toEqual(
      new LinkOwnTopItemCommand('ana', 'folder', slug('os'), year),
    );
  });

  it("shows it in no course the user doesn't read, nor in a top item's own course", async () => {
    const { bus, handler } = setup();
    for (const [user, course] of [
      ['bo', 'os'],
      ['ana', 'net'],
      ['ana', 'notes'],
    ])
      await expect(
        handler.execute(
          new ShowOwnTopItemCommand(user, 'folder', slug(course), null),
        ),
      ).rejects.toBeInstanceOf(NotReadableError);
    expect(bus.sent.filter((m) => m instanceof LinkOwnTopItemCommand)).toEqual(
      [],
    );
  });
});
