import {
  CourseSlugTakenError,
  NotOwnTopItemError,
  UnknownCourseError,
} from '../domain/errors.js';
import { AcademicYear, CourseName, Slug } from '../domain/values.js';
import {
  CreateCourseCommand,
  LinkOwnTopItemCommand,
  LinkTopItemCommand,
  UnlinkOwnTopItemCommand,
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

describe("a user's own top items", () => {
  const folder = { space: 'p:c1', key: 'notes' };

  async function withTops() {
    const t = await catalog();
    t.tops.byId.set('mine', {
      top: folder,
      owner: { type: 'user', id: 'ana' },
    });
    t.tops.byId.set('groups', {
      top: { space: 'p:c2', key: 'notes' },
      owner: { type: 'group', id: 'ana' },
    });
    t.tops.byId.set('shared', { top, owner: null });
    const link = (userId: string, itemId: string, slug = 'os') =>
      t.commands.execute(
        new LinkOwnTopItemCommand(userId, itemId, Slug.parse(slug), year),
      );
    const unlink = (userId: string, itemId: string) =>
      t.commands.execute(new UnlinkOwnTopItemCommand(userId, itemId));
    return { ...t, link, unlink };
  }

  it('link to a course by their owner, by space and key, moving when linked again', async () => {
    const { create, link, links } = await withTops();
    await create('os-old');
    const os = await create('os');

    await link('ana', 'mine', 'os-old');
    await link('ana', 'mine');

    expect([...links.byTop.values()]).toEqual([
      { top: folder, courseId: os.id, year },
    ]);
  });

  it("are no one else's to link: another user's, a group's or a shared space's are none", async () => {
    const { create, link, unlink, links } = await withTops();
    await create('os');

    for (const [userId, itemId] of [
      ['bob', 'mine'],
      ['ana', 'groups'],
      ['ana', 'shared'],
      ['ana', 'nothing'],
    ]) {
      await expect(link(userId, itemId)).rejects.toBeInstanceOf(
        NotOwnTopItemError,
      );
      await expect(unlink(userId, itemId)).rejects.toBeInstanceOf(
        NotOwnTopItemError,
      );
    }
    expect(links.byTop.size).toBe(0);
  });

  it('refuse an unknown course', async () => {
    const { link } = await withTops();
    await expect(link('ana', 'mine', 'nope')).rejects.toBeInstanceOf(
      UnknownCourseError,
    );
  });

  it('unlink by their owner, saying whether it was linked', async () => {
    const { create, link, unlink, links } = await withTops();
    await create('os');
    await link('ana', 'mine');

    expect(await unlink('ana', 'mine')).toEqual({ changed: true });
    expect(await unlink('ana', 'mine')).toEqual({ changed: false });
    expect(links.byTop.size).toBe(0);
  });
});
