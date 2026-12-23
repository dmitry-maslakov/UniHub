import { EventEmitter } from 'node:events';
import { DelayedError, type Job, type Worker } from 'bullmq';
import type { Executor } from '../../application/executor.js';
import type { RunJob } from '../../application/run-types.js';
import type { BuiltinRunners } from '../in-process/builtin-runners.js';
import type { Runs } from '../../application/runs.js';
import type { RunScheduler } from '../../application/scheduler.js';
import type { RunQueue } from './run-queue.js';
import { LOCK_MS } from './run-queue.js';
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

  it('leaves the run of a stalled job as it is, for the worker that takes it', async () => {
    const t = setup(['wiki']);
    await t.runWorkers.atStart();
    t.workers.get('wiki')!.emit('stalled', 'r1', 'active');
    await new Promise((resolve) => setImmediate(resolve));
    expect(t.calls).toEqual([]);
  });

  // a run going till it's stopped
  async function going() {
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
    const ended = t.processes.get('wiki')!(job, 'token', lock.signal);
    return { ...t, moved, lock, ended };
  }

  it('puts back a run it stops at shutdown', async () => {
    const t = await going();
    const closing = t.runWorkers.onModuleDestroy();
    await expect(t.ended).rejects.toBeInstanceOf(DelayedError);
    await closing;
    expect(t.calls).toEqual(['lost r1']);
    expect(t.moved).toHaveLength(1);
  });

  it('stops a run whose lock was lost, and leaves it to who has it now', async () => {
    const t = await going();
    t.lock.abort('its lock was lost');
    await expect(t.ended).rejects.toThrow('aborted');
    expect(t.calls).toEqual([]);
    expect(t.moved).toEqual([]);
  });

  it('puts off a job taken again while its run is still stopping here, and runs it after', async () => {
    const t = setup(['wiki']);
    await t.runWorkers.atStart();
    let signal!: AbortSignal;
    let end!: () => void;
    let executions = 0;
    t.executeWith(async (s) => {
      executions++;
      signal = s;
      await new Promise<void>((resolve) => (end = resolve));
      s.throwIfAborted();
    });
    const moved: number[] = [];
    const job = {
      id: 'r1',
      data: { runId: 'r1', connectionId: 'c1' },
      moveToDelayed: async (at: number) => void moved.push(at - Date.now()),
    } as unknown as Job<RunJob>;
    const take = (token: string) =>
      t.processes.get('wiki')!(job, token, new AbortController().signal);

    const first = take('one');
    await expect(take('two')).rejects.toBeInstanceOf(DelayedError);
    expect(executions).toBe(1);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toBeGreaterThan(LOCK_MS - 1_000);
    // its lock is another's: it's stopped, and leaves the row alone
    expect(signal.aborted).toBe(true);
    end();
    await expect(first).rejects.toBe('its lock was lost');
    expect(t.calls).toEqual([]);

    const again = take('three');
    end();
    await again;
    expect(executions).toBe(2);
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
