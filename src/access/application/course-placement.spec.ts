import { FakeBus } from '../../../test/fake-bus.js';
import {
  AcademicYear,
  type CourseSlug,
  ListCoursesQuery,
} from '../../catalog/contracts.js';
import {
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  RemoveCoursePlacementCommand,
  SetCoursePlacementCommand,
  type CoursePlacement,
} from '../../connections/contracts.js';
import { courseOf, readableOn, topItem, userOf } from './access.fakes.js';
import { PlaceCourseCommand, PlaceCourseHandler } from './course-placement.js';
import { IntoItselfError, NotReadableError, TooDeepError } from './errors.js';
import { MAX_STEPS } from './grouping.js';

const NOTES = 't~notesnotesnotesn';
const LABS = 't~labslabslabslabs';
const keyOf = (id: string) => ({
  space: 'canvas',
  key: `canvas.example/course:${id}`,
});

// ana reads os, notes and labs, courses of her own;
// bo reads nothing. Her placements are kept as the commands write them
function placing(
  placements: CoursePlacement[] = [],
  more: ReturnType<typeof courseOf>[] = [],
) {
  const kept = [...placements];
  const bus = new FakeBus([
    [
      ListCoursesQuery,
      ({ reader }: ListCoursesQuery) =>
        userOf(reader) === 'ana'
          ? [
              ...more,
              courseOf('os', [topItem('os-2026')]),
              courseOf(NOTES, [topItem('notes')]),
              courseOf(LABS, [topItem('labs')]),
            ]
          : [],
    ],
    [CourseSettingsOfQuery, () => []],
    [CoursePlacementsOfQuery, () => kept],
    [
      SetCoursePlacementCommand,
      ({ placement }: SetCoursePlacementCommand) => {
        kept.push(placement);
      },
    ],
    [RemoveCoursePlacementCommand, () => ({ changed: true })],
  ]);
  const handler = new PlaceCourseHandler(readableOn(bus), bus.commands);
  const place = (
    topItemId: string,
    into: string | null,
    year: number | null = null,
    userId = 'ana',
  ) =>
    handler.execute(
      new PlaceCourseCommand(
        userId,
        topItemId,
        into === null ? null : (into as CourseSlug),
        year === null ? null : AcademicYear.parse(year),
      ),
    );
  const writes = () =>
    bus.sent.filter(
      (m) =>
        m instanceof SetCoursePlacementCommand ||
        m instanceof RemoveCoursePlacementCommand,
    );
  return { place, writes };
}

describe('PlaceCourseHandler', () => {
  it('places a course in another by the top item it is, for a year, whose course it no longer is', async () => {
    const { place, writes } = placing();
    await place('notes', LABS, 2026);
    expect(writes()).toEqual([
      new SetCoursePlacementCommand('ana', {
        ...keyOf('notes'),
        into: keyOf('labs'),
        year: AcademicYear.parse(2026),
      }),
    ]);
    // notes is in labs' course now: its own is gone
    await expect(place('labs', NOTES)).rejects.toBeInstanceOf(NotReadableError);
  });

  it("answers a course or a top item she doesn't read as one not there, writing nothing", async () => {
    const { place, writes } = placing();
    await expect(place('nope', 'os')).rejects.toEqual(
      new NotReadableError('course'),
    );
    await expect(place('notes', 'nope')).rejects.toBeInstanceOf(
      NotReadableError,
    );
    await expect(place('notes', 'os', null, 'bo')).rejects.toBeInstanceOf(
      NotReadableError,
    );
    await expect(place('notes', null, null, 'bo')).rejects.toBeInstanceOf(
      NotReadableError,
    );
    expect(writes()).toEqual([]);
  });

  it('refuses a course into itself, or into one that would come back to it', async () => {
    await expect(placing().place('notes', NOTES)).rejects.toBeInstanceOf(
      IntoItselfError,
    );
    // both kept from before, each into the other: neither holds
    const cycle = placing([
      { ...keyOf('labs'), into: keyOf('notes'), year: null },
      { ...keyOf('notes'), into: keyOf('labs'), year: null },
    ]);
    await expect(cycle.place('notes', LABS)).rejects.toBeInstanceOf(
      IntoItselfError,
    );
    expect(cycle.writes()).toEqual([]);
  });

  it('takes a course of hers out of where she placed it', async () => {
    const { place, writes } = placing([
      { ...keyOf('notes'), into: keyOf('os-2026'), year: null },
    ]);
    await place('notes', null);
    expect(writes()).toEqual([
      new RemoveCoursePlacementCommand('ana', keyOf('notes')),
    ]);
  });

  it('refuses a course at the end of a chain longer than is followed', async () => {
    // c0 into c1 ... into c8, whose own target has gone: c8 holds them all
    const ids = Array.from({ length: MAX_STEPS + 1 }, (_, i) => `c${i}`);
    const { place, writes } = placing(
      ids.map((id, i) => ({
        ...keyOf(id),
        into: keyOf(i < MAX_STEPS ? ids[i + 1] : 'gone'),
        year: null,
      })),
      ids.map((id) => courseOf(id, [topItem(id)])),
    );
    await expect(place(ids[MAX_STEPS], LABS)).rejects.toBeInstanceOf(
      TooDeepError,
    );
    expect(writes()).toEqual([]);
  });
});
