import { UserDeletedEvent } from '../../identity/contracts.js';
import type { Connections } from './connections.js';
import {
  InMemoryCoursePlacements,
  InMemoryCourseSettings,
} from './connections.fakes.js';
import { CoursePlacements } from './course-placements.js';
import { CourseSettings } from './course-settings.js';
import { UserDeletedHandler } from './handlers.js';

const os = { space: 'canvas', key: 'os' };

describe('UserDeletedHandler', () => {
  it("removes a deleted user's connections, course settings and placements", async () => {
    const connections = { removeAllOf: vi.fn() };
    const settings = new CourseSettings(new InMemoryCourseSettings());
    const placements = new CoursePlacements(new InMemoryCoursePlacements());
    await settings.set('ana', [os], 'search');
    await placements.set('ana', {
      ...os,
      into: { space: 'canvas', key: 'net' },
      year: null,
    });
    await placements.set('bo', {
      ...os,
      into: { space: 'canvas', key: 'net' },
      year: null,
    });

    await new UserDeletedHandler(
      connections as unknown as Connections,
      settings,
      placements,
    ).handle(new UserDeletedEvent('ana'));

    expect(connections.removeAllOf).toHaveBeenCalledWith('ana');
    expect(await settings.of('ana')).toEqual([]);
    expect(await placements.of('ana')).toEqual([]);
    expect(await placements.of('bo')).toHaveLength(1);
  });
});
