import { Delivery, RunInitiator, type Manifest } from '@app/connector-kit';
import { hubStarts, scheduleOf, wayOf, type Runner } from './runner.js';

const runner = (
  transport: Runner['transport'],
  manifest: Partial<Manifest> | null,
  confirms = true,
): Runner => ({
  id: 'c',
  transport,
  trusted: true,
  confirms,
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

  it('has the hub start its runs when its manifest says so', () => {
    expect(hubStarts(runner('grpc', { initiator: RunInitiator.HUB }))).toBe(
      true,
    );
    expect(
      hubStarts(runner('grpc', { initiator: RunInitiator.CONNECTOR })),
    ).toBe(false);
    expect(hubStarts(runner('grpc', null))).toBe(false);
    expect(
      hubStarts(runner('builtin', { initiator: RunInitiator.CONNECTOR })),
    ).toBe(true);
  });

  it('has the hub start none of one with no sync runs', () => {
    expect(
      hubStarts(runner('builtin', { initiator: RunInitiator.HUB }, false)),
    ).toBe(false);
    expect(
      hubStarts(runner('grpc', { initiator: RunInitiator.HUB }, false)),
    ).toBe(false);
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
