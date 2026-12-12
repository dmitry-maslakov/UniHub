import { Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { PrismaHealthIndicator } from '@nestjs/terminus';
import { RateLimitError, WaitingError, type Job, type Queue } from 'bullmq';
import { PluginName } from '@app/kernel';
import { ModelUnavailableError } from '@app/plugin-sdk';
import { testMeter } from '../../../test/metrics.js';
import { sha256 } from '../../../test/sha256.js';
import type { PrismaService } from '../../platform/database/prisma.service.js';
import type { roleConfig } from '../../platform/role/role.config.js';
import type { DeliverMessage } from '../application/deliver-message.js';
import type { PluginJob } from '../application/plugin-job.js';
import type { ProcessContent } from '../application/process-content.js';
import { TextIndexUnavailableError } from '../application/ports.js';
import type { UnpackContent } from '../application/unpack-content.js';
import { ModelsWorker } from './models.worker.js';
import { OUTAGE_PAUSE_MS } from './pausing.worker.js';
import { PluginsWorker } from './plugins.worker.js';
import type { IndexJob } from './search/search-index.queue.js';
import { SearchIndexWorker } from './search/search-index.worker.js';

const data: PluginJob = {
  kind: 'process',
  key: {
    hash: sha256('%PDF lecture'),
    processor: PluginName.parse('pdf'),
    version: 1,
  },
};
const job = (fields: Partial<Job> = {}) =>
  ({ id: 'job-1', data, ...fields }) as Job<PluginJob>;
const healthOf = (database: 'up' | 'down') =>
  ({
    pingCheck: () => ({
      withTimeout: async () => ({ database: { status: database } }),
    }),
  }) as unknown as PrismaHealthIndicator;
const prisma = {} as PrismaService;

// the plugins' worker, its jobs run by `run`
function plugins(
  run: (signal: AbortSignal) => Promise<unknown>,
  database: 'up' | 'down' = 'up',
) {
  const giveUp = vi.fn(async (_job: PluginJob) => {});
  const queue = { rateLimit: vi.fn(async () => {}) };
  const metrics = testMeter();
  const worker = new PluginsWorker(
    {} as DeliverMessage,
    {
      run: () => run(new AbortController().signal),
      giveUp,
    } as unknown as ProcessContent,
    {
      run: (_: unknown, signal: AbortSignal) => run(signal),
    } as unknown as UnpackContent,
    healthOf(database),
    prisma,
    queue as unknown as Queue<PluginJob>,
    metrics.meter,
  );
  return { worker, queue, metrics, giveUp };
}
const fails = async () => {
  throw new Error('plugin failed');
};

describe('PausingWorker', () => {
  it("lets a job's own failure spend an attempt", async () => {
    const { worker, queue } = plugins(fails);
    await expect(worker.process(job())).rejects.toThrow('plugin failed');
    expect(queue.rateLimit).not.toHaveBeenCalled();
  });

  it('waits out the database being away without spending an attempt', async () => {
    const { worker, queue } = plugins(fails, 'down');
    await expect(worker.process(job())).rejects.toBeInstanceOf(RateLimitError);
    expect(queue.rateLimit).toHaveBeenCalledWith(OUTAGE_PAUSE_MS);
  });

  it('stops a job at shutdown and puts it back to wait without spending an attempt', async () => {
    const moveToWait = vi.fn(async () => 0);
    const { worker } = plugins(
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    const unpack = { ...data, kind: 'unpack' } as unknown as PluginJob;
    const running = worker.process(
      job({ data: unpack, moveToWait } as unknown as Partial<Job>),
      'token-1',
    );
    worker.onModuleDestroy();
    await expect(running).rejects.toBeInstanceOf(WaitingError);
    expect(moveToWait).toHaveBeenCalledWith('token-1');
  });

  it('gives up only on a job that will not run again, and carries on past a give-up that fails', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const { worker, giveUp } = plugins(fails);
    const err = new Error('out of attempts');

    await worker.failed(job({ attemptsMade: 1 }), err);
    expect(giveUp).not.toHaveBeenCalled();
    await worker.failed(job({ finishedOn: 1 }), err);
    expect(giveUp).toHaveBeenCalledExactlyOnceWith(data);

    giveUp.mockRejectedValueOnce(new Error('database away'));
    error.mockClear();
    await expect(
      worker.failed(job({ finishedOn: 1 }), err),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('counts plugin jobs as they come out, and those given up for good apart', async () => {
    const { worker, metrics } = plugins(fails);
    worker.countCompleted(job());
    worker.countFailed(job({ attemptsMade: 1 }));
    worker.countFailed(job({ attemptsMade: 5, finishedOn: 1 }));
    expect(await metrics.read()).toEqual({
      'unihub.plugin.jobs{plugin=pdf,outcome=completed}': 1,
      'unihub.plugin.jobs{plugin=pdf,outcome=failed}': 2,
      'unihub.plugin.dead_letters{plugin=pdf}': 1,
    });
  });
});

describe('SearchIndexWorker', () => {
  it('logs an error once the pauses in a row reach twenty, a warning before', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const run = async () => {
      throw new TextIndexUnavailableError('connect ECONNREFUSED');
    };
    const worker = new SearchIndexWorker(
      { run } as never,
      { run } as never,
      healthOf('up'),
      prisma,
      { rateLimit: async () => {} } as unknown as Queue<IndexJob>,
      { worker: true } as ConfigType<typeof roleConfig>,
    );
    const indexJob = {
      id: 'job-1',
      data: { key: data.key },
    } as unknown as Job<IndexJob>;
    warn.mockClear();
    error.mockClear();

    for (let i = 0; i < 20; i++) await worker.process(indexJob).catch(() => {});

    expect(warn).toHaveBeenCalledTimes(19);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('ModelsWorker', () => {
  function models(run: () => Promise<unknown>, counts: number[] = [0]) {
    const queue = {
      getJobCounts: vi.fn(async () => ({ waiting: counts.shift() ?? 0 })),
      rateLimit: vi.fn(async () => {}),
    };
    const worker = new ModelsWorker(
      { run } as unknown as ProcessContent,
      healthOf('up'),
      prisma,
      queue as unknown as Queue<PluginJob>,
      testMeter().meter,
      { models: true } as ConfigType<typeof roleConfig>,
    );
    return { worker, queue };
  }

  it('fails a job whose model is away ten times running, counted by job', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const { worker, queue } = models(async () => {
      throw new ModelUnavailableError('the model answered 503');
    });
    // nine waits, the other job in between starts the count anew
    for (let i = 0; i < 9; i++)
      await expect(worker.process(job())).rejects.toThrow(RateLimitError);
    await expect(worker.process(job({ id: 'job-2' }))).rejects.toThrow(
      RateLimitError,
    );
    for (let i = 0; i < 9; i++)
      await expect(worker.process(job())).rejects.toThrow(RateLimitError);
    const failure = await worker.process(job()).catch((err: unknown) => err);
    expect(failure).not.toBeInstanceOf(RateLimitError);
    expect((failure as Error).message).toContain('job-1');
    expect(queue.rateLimit).toHaveBeenCalledTimes(19);
  });

  it('is drained once the queue has nothing to do, and not at shutdown with work left', async () => {
    expect(await models(async () => {}, [0]).worker.drained()).toBe(true);
    const { worker } = models(async () => {}, [1, 1, 1]);
    const draining = worker.drained();
    worker.onModuleDestroy();
    expect(await draining).toBe(false);
  });
});
