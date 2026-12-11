import { InMemoryCoursePlacements } from './connections.fakes.js';
import { CoursePlacements } from './course-placements.js';

const notes = { space: 'p:1', key: 'notes' };
const labs = { space: 'p:1', key: 'labs' };
const wiki = { space: 'pmwiki', key: 'os' };

function coursePlacements() {
  return new CoursePlacements(new InMemoryCoursePlacements());
}

describe('CoursePlacements', () => {
  it("places top items by space and key and takes them out, each user's own", async () => {
    const service = coursePlacements();
    await service.set('ana', {
      ...notes,
      into: { courseId: 'os' },
      year: 2026,
    });
    await service.set('ana', { ...wiki, into: { anchor: notes }, year: null });
    await service.set('bo', {
      ...notes,
      into: { courseId: 'net' },
      year: null,
    });
    expect(await service.of('ana')).toEqual([
      { ...notes, into: { courseId: 'os' }, year: 2026 },
      { ...wiki, into: { anchor: notes }, year: null },
    ]);

    expect(await service.remove('ana', notes)).toBe(true);
    expect(await service.remove('ana', labs)).toBe(false);
    expect(await service.of('ana')).toEqual([
      { ...wiki, into: { anchor: notes }, year: null },
    ]);
    expect(await service.of('bo')).toHaveLength(1);
  });

  it('moves one placed already, its year too', async () => {
    const service = coursePlacements();
    await service.set('ana', {
      ...notes,
      into: { courseId: 'os' },
      year: 2026,
    });
    await service.set('ana', { ...notes, into: { anchor: wiki }, year: null });
    expect(await service.of('ana')).toEqual([
      { ...notes, into: { anchor: wiki }, year: null },
    ]);
  });

  it("removes a deleted user's, nobody else's", async () => {
    const service = coursePlacements();
    await service.set('ana', {
      ...notes,
      into: { courseId: 'os' },
      year: null,
    });
    await service.set('bo', { ...notes, into: { courseId: 'os' }, year: null });

    await service.removeAllOf('ana');
    expect(await service.of('ana')).toEqual([]);
    expect(await service.of('bo')).toHaveLength(1);
  });
});
