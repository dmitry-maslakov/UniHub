import { EventEmitter } from 'node:events';
import { DelayedError, type Job, type Worker } from 'bullmq';
import type { Executor } from '../../application/executor.js';
import type { RunJob } from '../../application/run-types.js';
import type { BuiltinRunners } from '../in-process/sdk-builtin-runners.js';
import type { Runs } from '../../application/runs.js';
import type { RunScheduler } from '../../application/scheduler.js';
import type { RunQueue } from './run-queues.js';
import { RunWorkers } from './run-workers.js';

// a worker as RunWorkers uses it: its events, a job it cancels
class FakeWorker extends EventEmitter {
  cancelled: string[] = [];
  closed = false;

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
    processor: (id: string, process: Process) => {
      processes.set(id, process);
      return worker(id);
    },
  } as unknown as RunQueue;
  const builtin = {
    names: () => builtinNames,
  } as unknown as BuiltinRunners;
  let execute: (signal: AbortSignal) => Promise<void> = async () => {};
  const executor = {
    execute: (_c: string, _j: RunJob, signal: AbortSignal) => execute(signal),
  } as unknown as Executor;
  const calls: string[] = [];
  const runs = {
    lost: async (id: string) => void calls.push(`lost ${id}`),
    broke: async (c: string, id: string, message: string) =>
      void calls.push(`broke ${c} ${id}: ${message}`),
    recover: async () => {},
  } as unknown as Runs;
  const scheduler = { reconcile: async () => {} } as unknown as RunScheduler;
  const workersOf = new RunWorkers(queues, builtin, executor, runs, scheduler, {
    worker: true,
  } as never);
  return {
    workers,
    processes,
    calls,
    runWorkers: workersOf,
    executeWith: (fn: typeof execute) => (execute = fn),
  };
}

describe('RunWorkers', () => {
  it("ends the run of a job the queue failed, so it doesn't hold its connection", async () => {
    const t = setup(['wiki']);
    await t.runWorkers.atStart();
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
    await t.runWorkers.atStart();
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
    await t.runWorkers.atStart();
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
