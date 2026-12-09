import { cutoffs } from './lifecycle.js';

describe('cutoffs', () => {
  it('count the insurance in days and the grace in hours back from now', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    expect(cutoffs(now, { insuranceDays: 30, gcGraceHours: 24 })).toEqual({
      insurance: new Date('2026-12-01T12:00:00Z'),
      grace: new Date('2026-12-30T12:00:00Z'),
    });
  });
});
