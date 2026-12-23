import { scheduleOf } from './runner.js';

describe('scheduleOf', () => {
  const hour = 60 * 60_000;

  it('runs a connection every period at an offset its id alone gives', () => {
    const a = scheduleOf('a', hour);
    expect(a).toEqual(scheduleOf('a', hour));
    expect(a.every).toBe(hour);
    expect(a.offset).toBeGreaterThan(0);
    expect(a.offset).toBeLessThanOrEqual(hour);
  });

  it("spreads a connector's connections over the period", () => {
    const offsets = new Set(
      Array.from({ length: 50 }, (_, i) => scheduleOf(`c${i}`, hour).offset),
    );
    expect(offsets.size).toBeGreaterThan(45);
  });
});
