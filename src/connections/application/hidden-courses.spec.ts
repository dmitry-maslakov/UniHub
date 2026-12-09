import { InMemoryHiddenCourses } from './connections.fakes.js';
import { HiddenCourses } from './hidden-courses.js';

const os = { space: 'canvas', key: 'os' };
const net = { space: 'canvas', key: 'net' };
const wiki = { space: 'pmwiki', key: 'ai' };

function hiddenCourses() {
  const rows = new InMemoryHiddenCourses();
  return { rows, service: new HiddenCourses(rows) };
}

describe('HiddenCourses', () => {
  it("hides courses by space and key and shows them again, each user's own", async () => {
    const { service } = hiddenCourses();
    await service.hide('ana', [wiki, os]);
    await service.hide('ana', [os, net]);
    await service.hide('bo', [os]);
    expect(await service.of('ana')).toEqual([net, os, wiki]);

    await service.unhide('ana', [os, { space: 'pmwiki', key: 'os' }]);
    expect(await service.of('ana')).toEqual([net, wiki]);
    expect(await service.of('bo')).toEqual([os]);
  });

  it('tells a course of one space from the same key in another', async () => {
    const { service } = hiddenCourses();
    await service.hide('ana', [os]);
    expect(await service.of('ana')).not.toContainEqual({
      space: 'pmwiki',
      key: 'os',
    });
  });

  it('asks nothing of the store for no courses', async () => {
    const { rows, service } = hiddenCourses();
    const hide = vi.spyOn(rows, 'hide');
    const unhide = vi.spyOn(rows, 'unhide');
    await service.hide('ana', []);
    await service.unhide('ana', []);
    expect(hide).not.toHaveBeenCalled();
    expect(unhide).not.toHaveBeenCalled();
  });

  it("removes a deleted user's, nobody else's", async () => {
    const { service } = hiddenCourses();
    await service.hide('ana', [os]);
    await service.hide('bo', [os]);

    await service.removeAllOf('ana');
    expect(await service.of('ana')).toEqual([]);
    expect(await service.of('bo')).toEqual([os]);
  });
});
