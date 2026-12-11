import {
  CourseSlugTakenError,
  OwnSpaceError,
  UnknownCourseError,
} from '../domain/errors.js';
import { AcademicYear, CourseName, Slug } from '../domain/values.js';
import {
  CreateCourseCommand,
  LinkTopItemCommand,
  UnlinkTopItemCommand,
} from './commands.js';
import { keyOf, onFakes } from './handlers.fakes.js';

const top = { space: 'canvas', key: 'canvas.example/course:1388' };
const year = AcademicYear.parse(2026);

async function catalog() {
  const fakes = await onFakes();
  const create = (slug: string) =>
    fakes.commands.execute(
      new CreateCourseCommand(Slug.parse(slug), CourseName.parse(slug)),
    );
  return { ...fakes, create };
}

describe('course commands', () => {
  it('make a course, one per slug', async () => {
    const { create, courses } = await catalog();

    const { id } = await create('os');

    expect(courses.bySlug.get('os')?.id).toBe(id);
    await expect(create('os')).rejects.toBeInstanceOf(CourseSlugTakenError);
  });

  it('link a top item to one course, moving it when linked again', async () => {
    const { commands, create, links } = await catalog();
    const os = await create('os');
    await create('os-old');

    for (const slug of ['os-old', 'os'])
      await commands.execute(
        new LinkTopItemCommand(Slug.parse(slug), top, year),
      );

    expect([...links.byTop.values()]).toEqual([{ top, courseId: os.id, year }]);
  });

  it('refuse an unknown course, and link a top item no connector reported all the same', async () => {
    const { commands, create, links } = await catalog();
    const os = await create('os');
    const unsent = { ...top, key: 'unsent' };

    await expect(
      commands.execute(new LinkTopItemCommand(Slug.parse('nope'), top, null)),
    ).rejects.toBeInstanceOf(UnknownCourseError);
    await commands.execute(
      new LinkTopItemCommand(Slug.parse('os'), unsent, null),
    );
    expect(links.byTop.get(keyOf(unsent))).toMatchObject({ courseId: os.id });
  });

  it("refuse a top item of a user's own space, linking nothing", async () => {
    const { commands, create, links } = await catalog();
    await create('os');
    links.ownSpaces.add('p:ana-uploads');

    await expect(
      commands.execute(
        new LinkTopItemCommand(
          Slug.parse('os'),
          { space: 'p:ana-uploads', key: 'notes' },
          null,
        ),
      ),
    ).rejects.toBeInstanceOf(OwnSpaceError);
    expect(links.byTop.size).toBe(0);
  });

  it('keep the space and the key apart: the same key in another space is another item', async () => {
    const { commands, create, links } = await catalog();
    await create('os');

    await commands.execute(new LinkTopItemCommand(Slug.parse('os'), top, year));

    expect(
      await commands.execute(
        new UnlinkTopItemCommand({ space: 'p:1', key: top.key }),
      ),
    ).toEqual({ changed: false });
    expect(links.byTop.size).toBe(1);
  });

  it('unlink a top item, saying whether it was linked, an unknown one too', async () => {
    const { commands, create } = await catalog();
    await create('os');
    await commands.execute(new LinkTopItemCommand(Slug.parse('os'), top, year));

    const unlink = (key = top.key) =>
      commands.execute(new UnlinkTopItemCommand({ ...top, key }));
    expect(await unlink()).toEqual({ changed: true });
    expect(await unlink()).toEqual({ changed: false });
    expect(await unlink('nope')).toEqual({ changed: false });
  });
});
