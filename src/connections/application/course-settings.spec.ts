import { InMemoryCourseSettings } from './connections.fakes.js';
import { CourseSettings } from './course-settings.js';

const os = { space: 'canvas', key: 'os' };
const net = { space: 'canvas', key: 'net' };
const wiki = { space: 'pmwiki', key: 'ai' };

function courseSettings() {
  const rows = new InMemoryCourseSettings();
  return { rows, service: new CourseSettings(rows) };
}

describe('CourseSettings', () => {
  it("sets top items' modes by space and key and takes them back, each user's own", async () => {
    const { service } = courseSettings();
    await service.set('ana', [wiki, os], 'background');
    await service.set('ana', [os, net], 'search');
    await service.set('bo', [os], 'main');
    expect(await service.of('ana')).toEqual([
      { ...net, mode: 'search' },
      { ...os, mode: 'search' },
      { ...wiki, mode: 'background' },
    ]);

    await service.reset('ana', [os, { space: 'pmwiki', key: 'os' }]);
    expect(await service.of('ana')).toEqual([
      { ...net, mode: 'search' },
      { ...wiki, mode: 'background' },
    ]);
    expect(await service.of('bo')).toEqual([{ ...os, mode: 'main' }]);
  });

  it('tells a top item of one space from the same key in another', async () => {
    const { service } = courseSettings();
    await service.set('ana', [os], 'main');
    expect(await service.of('ana')).not.toContainEqual(
      expect.objectContaining({ space: 'pmwiki', key: 'os' }),
    );
  });

  it('asks nothing of the store for no top items', async () => {
    const { rows, service } = courseSettings();
    const set = vi.spyOn(rows, 'set');
    const reset = vi.spyOn(rows, 'reset');
    await service.set('ana', [], 'main');
    await service.reset('ana', []);
    expect(set).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("removes a deleted user's, nobody else's", async () => {
    const { service } = courseSettings();
    await service.set('ana', [os], 'main');
    await service.set('bo', [os], 'search');

    await service.removeAllOf('ana');
    expect(await service.of('ana')).toEqual([]);
    expect(await service.of('bo')).toEqual([{ ...os, mode: 'search' }]);
  });
});
