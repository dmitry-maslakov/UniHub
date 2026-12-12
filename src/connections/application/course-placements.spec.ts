import { InMemoryCoursePlacements } from './connections.fakes.js';
import { CoursePlacements } from './course-placements.js';

const notes = { space: 'p:1', key: 'notes' };
const labs = { space: 'p:1', key: 'labs' };
const wiki = { space: 'pmwiki', key: 'os' };

describe('CoursePlacements', () => {
  it("places top items and takes them out, each user's own", async () => {
    const service = new CoursePlacements(new InMemoryCoursePlacements());
    await service.set('ana', { ...notes, into: labs, year: 2026 });
    await service.set('ana', { ...wiki, into: notes, year: null });
    await service.set('bo', { ...notes, into: wiki, year: null });

    expect(await service.remove('ana', notes)).toBe(true);
    expect(await service.remove('ana', labs)).toBe(false);
    expect(await service.of('ana')).toEqual([
      { ...wiki, into: notes, year: null },
    ]);
    expect(await service.of('bo')).toEqual([
      { ...notes, into: wiki, year: null },
    ]);
  });

  it('moves one placed already, its year too', async () => {
    const service = new CoursePlacements(new InMemoryCoursePlacements());
    await service.set('ana', { ...notes, into: labs, year: 2026 });
    await service.set('ana', { ...notes, into: wiki, year: null });
    expect(await service.of('ana')).toEqual([
      { ...notes, into: wiki, year: null },
    ]);
  });
});
