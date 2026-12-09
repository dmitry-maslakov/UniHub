import { EventEmitter } from 'node:events';
import { Delivery, RunInitiator } from '@app/connector-kit';
import { DelayedError, type Job, type Worker } from 'bullmq';
import type { Executor } from '../../application/executor.js';
import type { BuiltinRunners, RunJob } from '../../application/ports.js';
import type { PushRuns } from '../../application/push-runs.js';
import type { Runs } from '../../application/runs.js';
import { FakeConnections, runner } from '../../application/runs.fakes.js';
import type { RunScheduler } from '../../application/scheduler.js';
import type { BullmqRunQueues } from './run-queues.js';
import { RunWorkers } from './run-workers.js';

// a worker as RunWorkers uses it: its events, its stalled check, a job it
// cancels
class FakeWorker extends EventEmitter {
  stalledCheck = false;
  cancelled: string[] = [];
  closed = false;

  startStalledCheckTimer() {
    this.stalledCheck = true;
    return Promise.resolve();
  }

  cancelJob(id: string) {
    this.cancelled.push(id);
  }

  async close() {
    this.closed = true;
  }
}

type Process = (
  job: Job<RunJob>,
  token?: string,
  signal?: AbortSignal,
) => Promise<void>;

function setup(builtinNames: string[] = []) {
  const workers = new Map<string, FakeWorker>();
  const processes = new Map<string, Process>();
  const worker = (id: string) => {
    const w = new FakeWorker();
    workers.set(id, w);
    return w as unknown as Worker<RunJob>;
  };
  const queues = {
    taker: worker,
    processor: (id: string, process: Process) => {
      processes.set(id, process);
      return worker(id);
    },
  } as unknown as BullmqRunQueues;
  const ports = new FakeConnections();
  const builtin = {
    names: () => builtinNames,
  } as unknown as BuiltinRunners;
  let execute: (signal: AbortSignal) => Promise<void> = async () => {};
  const executor = {
    execute: (_c: string, _j: RunJob, signal: AbortSignal) => execute(signal),
  } as unknown as Executor;
  const dispatched: { connectorId: string; signal: AbortSignal }[] = [];
  const push = {
    dispatch: async (connectorId: string, signal: AbortSignal) =>
      void dispatched.push({ connectorId, signal }),
  } as unknown as PushRuns;
  const calls: string[] = [];
  const runs = {
    lost: async (id: string) => void calls.push(`lost ${id}`),
    broke: async (c: string, id: string, message: string) =>
      void calls.push(`broke ${c} ${id}: ${message}`),
  } as unknown as Runs;
  const scheduler = {} as RunScheduler;
  const workersOf = new RunWorkers(
    queues,
    ports,
    builtin,
    executor,
    push,
    runs,
    scheduler,
    { worker: true } as never,
  );
  return {
    workers,
    processes,
    ports,
    dispatched,
    calls,
    runWorkers: workersOf,
    executeWith: (fn: typeof execute) => (execute = fn),
  };
}

const pushing = (id: string) =>
  runner(id, 'grpc', RunInitiator.HUB, Delivery.PUSH);

describe('RunWorkers', () => {
  it('runs an external connector once it described itself, as its manifest says', async () => {
    const t = setup();
    t.ports.runnersById.set('late', { ...runner('late'), manifest: null });
    await t.runWorkers.refresh();
    expect(t.workers.size).toBe(0);

    // it described itself: push
    t.ports.runnersById.set('late', pushing('late'));
    await t.runWorkers.refresh();
    expect(t.workers.get('late')!.stalledCheck).toBe(true);
    expect(t.dispatched.map((d) => d.connectorId)).toEqual(['late']);

    // once is enough
    await t.runWorkers.refresh();
    expect(t.dispatched).toHaveLength(1);
  });

  it('hands out runs while a connector says push, and stops once it says pull or is gone', async () => {
    const t = setup();
    t.ports.runnersById.set('acs', runner('acs'));
    await t.runWorkers.refresh();
    expect(t.dispatched).toEqual([]);

    t.ports.runnersById.set('acs', pushing('acs'));
    await t.runWorkers.refresh();
    const first = t.dispatched[0].signal;
    expect(first.aborted).toBe(false);

    t.ports.runnersById.set('acs', runner('acs'));
    await t.runWorkers.refresh();
    expect(first.aborted).toBe(true);
    // the same worker takes its runs: only the handing out stopped
    expect(t.workers.size).toBe(1);

    t.ports.runnersById.set('acs', pushing('acs'));
    await t.runWorkers.refresh();
    expect(t.dispatched).toHaveLength(2);
    t.ports.runnersById.delete('acs');
    await t.runWorkers.refresh();
    expect(t.dispatched[1].signal.aborted).toBe(true);
  });

  it("ends the run of a job the queue failed, so it doesn't hold its connection", async () => {
    const t = setup(['wiki']);
    await t.runWorkers.refresh();
    t.workers
      .get('wiki')!
      .emit(
        'failed',
        { id: 'r1', data: { runId: 'r1', connectionId: 'c1' } },
        new Error('job stalled more than allowable limit'),
      );
    await new Promise((resolve) => setImmediate(resolve));
    expect(t.calls).toEqual([
      'broke wiki r1: job stalled more than allowable limit',
    ]);
  });

  it('puts back a run whose lock was lost, as at shutdown', async () => {
    const t = setup(['wiki']);
    await t.runWorkers.refresh();
    t.executeWith(async (signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      throw new Error('aborted');
    });
    const moved: number[] = [];
    const job = {
      id: 'r1',
      data: { runId: 'r1', connectionId: 'c1' },
      moveToDelayed: async (at: number) => void moved.push(at),
    } as unknown as Job<RunJob>;
    const lock = new AbortController();
    const going = t.processes.get('wiki')!(job, 'token', lock.signal);
    lock.abort('its lock was lost');
    await expect(going).rejects.toBeInstanceOf(DelayedError);
    expect(t.calls).toEqual(['lost r1']);
    expect(moved).toHaveLength(1);
  });

  it('lets a run that broke fail', async () => {
    const t = setup(['wiki']);
    await t.runWorkers.refresh();
    t.executeWith(async () => {
      throw new Error('broke');
    });
    const job = {
      id: 'r1',
      data: { runId: 'r1', connectionId: 'c1' },
    } as unknown as Job<RunJob>;
    await expect(
      t.processes.get('wiki')!(job, 'token', new AbortController().signal),
    ).rejects.toThrow('broke');
    expect(t.calls).toEqual([]);
  });
});
