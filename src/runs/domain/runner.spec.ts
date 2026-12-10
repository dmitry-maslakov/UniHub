import { Delivery, RunInitiator, type Manifest } from '@app/connector-kit';
import { hubStarts, scheduleOf, wayOf, type Runner } from './runner.js';

const runner = (
  transport: Runner['transport'],
  manifest: Partial<Manifest> | null,
): Runner => ({
  id: 'c',
  transport,
  trusted: true,
  manifest: manifest as Manifest | null,
});

describe('a runner', () => {
  it('is run in process when built in, and otherwise as its manifest delivers', () => {
    expect(wayOf(runner('builtin', { delivery: Delivery.PULL }))).toBe(
      'in-process',
    );
    expect(wayOf(runner('http', { delivery: Delivery.PUSH }))).toBe('push');
    expect(wayOf(runner('grpc', { delivery: Delivery.PULL }))).toBe('pull');
    // one that hasn't described itself takes its runs, if any
    expect(wayOf(runner('grpc', null))).toBe('pull');
  });

  it('has the hub start its runs when its manifest says so, a built-in one as any other', () => {
    for (const transport of ['grpc', 'builtin'] as const) {
      expect(
        hubStarts(runner(transport, { initiator: RunInitiator.HUB })),
      ).toBe(true);
      // one that decides itself, or whose users write (uploads)
      expect(
        hubStarts(runner(transport, { initiator: RunInitiator.CONNECTOR })),
      ).toBe(false);
    }
    expect(hubStarts(runner('grpc', null))).toBe(false);
  });
});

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
