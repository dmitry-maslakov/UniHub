import { RunInitiator } from '@app/connector-kit';
import { scheduleOf } from '../domain/runner.js';
import {
  config,
  connection,
  FakeConnections,
  FakeSchedules,
  runner,
} from './runs.fakes.js';
import { RunScheduler } from './scheduler.js';

const HOUR = 60 * 60_000;

function setup() {
  const schedules = new FakeSchedules();
  const ports = new FakeConnections(
    [
      runner('wiki', 'builtin', RunInitiator.HUB),
      // a built-in one whose users write (uploads)
      runner('drop', 'builtin', RunInitiator.CONNECTOR),
      runner('own', 'grpc', RunInitiator.CONNECTOR),
    ],
    [
      connection('w1', 'wiki'),
      connection('w2', 'wiki', { status: 'rejected' }),
      connection('o1', 'own'),
    ],
  );
  const scheduler = new RunScheduler(schedules, ports, config());
  return { schedules, ports, scheduler };
}

describe('RunScheduler', () => {
  it('schedules a connection the hub starts runs of, hourly at its own offset', async () => {
    const { scheduler, schedules } = setup();
    await scheduler.follow('w1');
    await scheduler.follow('o1');
    expect([...schedules.set_]).toEqual([['w1', scheduleOf('w1', HOUR)]]);

    await scheduler.forget('w1');
    expect(schedules.set_.size).toBe(0);
  });

  it("drops the schedule of a connection whose connector now starts its own, or that's gone", async () => {
    const { scheduler, schedules, ports } = setup();
    await schedules.set('o1', scheduleOf('o1', HOUR));
    await schedules.set('gone', scheduleOf('gone', HOUR));
    await scheduler.follow('o1');
    await scheduler.follow('gone');
    expect(schedules.set_.size).toBe(0);
    expect(ports.connections.size).toBe(3);
  });

  it('keeps at start the schedules of every connection the hub runs, and no other', async () => {
    const { scheduler, schedules } = setup();
    await schedules.set('gone', scheduleOf('gone', HOUR));
    await scheduler.reconcile();
    // a rejected one keeps its schedule: its runs are skipped till it's
    // configured again
    expect([...schedules.set_.keys()].sort()).toEqual(['w1', 'w2']);
  });
});
