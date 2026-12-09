import { cutoffs, unreferenced } from './lifecycle.js';

describe('cutoffs', () => {
  it('count the insurance in days and the grace in hours back from now', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    expect(cutoffs(now, { insuranceDays: 30, gcGraceHours: 24 })).toEqual({
      insurance: new Date('2026-12-01T12:00:00Z'),
      grace: new Date('2026-12-30T12:00:00Z'),
    });
  });
});

describe('unreferenced', () => {
  it('keeps the hashes a content ref holds', () => {
    expect(unreferenced(['a', 'b'], new Set(['a']), [], new Set())).toEqual([
      'b',
    ]);
  });

  it('keeps a member of an archive that is held, for as long as it is', () => {
    const archived = [{ content: 'm', root: 'zip' }];
    expect(
      unreferenced(['m', 'x'], new Set(), archived, new Set(['zip'])),
    ).toEqual(['x']);
  });

  it('lets go of a member of an archive nobody holds any more', () => {
    const archived = [{ content: 'm', root: 'zip' }];
    expect(unreferenced(['m'], new Set(), archived, new Set())).toEqual(['m']);
  });

  it('counts a member only once, and a hash listed twice once', () => {
    const archived = [
      { content: 'm', root: 'zip' },
      { content: 'm', root: 'tar' },
    ];
    expect(unreferenced(['x', 'x'], new Set(), archived, new Set())).toEqual([
      'x',
    ]);
    expect(unreferenced(['m'], new Set(), archived, new Set(['tar']))).toEqual(
      [],
    );
  });
});
