import {
  ConnectionRemovedEvent,
  ConnectorAnnouncedEvent,
  RunRequestedEvent,
} from '../../connections/contracts.js';
import {
  ConnectionRemovedHandler,
  ConnectorAnnouncedHandler,
  RunRequestedHandler,
} from './handlers.js';
import type { Runs } from './runs.js';
import type { RunScheduler } from './scheduler.js';

const fakes = () => {
  const calls: string[] = [];
  const runs = {
    request: async (id: string, trigger: string) =>
      void calls.push(`request ${id} ${trigger}`),
  } as unknown as Runs;
  const scheduler = {
    follow: async (id: string) => void calls.push(`follow ${id}`),
    forget: async (id: string) => void calls.push(`forget ${id}`),
    followConnector: async (id: string) =>
      void calls.push(`follow connector ${id}`),
  } as unknown as RunScheduler;
  return { calls, runs, scheduler };
};

describe("connections' events", () => {
  it('queue a run, and schedule a connection just configured first', async () => {
    const { calls, runs, scheduler } = fakes();
    const handler = new RunRequestedHandler(runs, scheduler);
    await handler.handle(new RunRequestedEvent('c', 'configure'));
    await handler.handle(new RunRequestedEvent('c', 'manual'));
    expect(calls).toEqual([
      'follow c',
      'request c configure',
      'request c manual',
    ]);
  });

  it("drop a removed connection's schedule", async () => {
    const { calls, scheduler } = fakes();
    await new ConnectionRemovedHandler(scheduler).handle(
      new ConnectionRemovedEvent('c', 'space'),
    );
    expect(calls).toEqual(['forget c']);
  });

  it("follow a connector's manifest in its connections' schedules", async () => {
    const { calls, scheduler } = fakes();
    await new ConnectorAnnouncedHandler(scheduler).handle(
      new ConnectorAnnouncedEvent('acs'),
    );
    expect(calls).toEqual(['follow connector acs']);
  });
});
