import { Logger } from '@nestjs/common';
import type { PrismaHealthIndicator } from '@nestjs/terminus';
import { RateLimitError, type Job, type Queue } from 'bullmq';
import { PluginName } from '@app/kernel';
import { sha256 } from '../../../../test/sha256.js';
import type { PrismaService } from '../../../platform/database/prisma.service.js';
import { roleSettings } from '../../../platform/role/role.config.js';
import type { IndexRecord } from '../../application/index-record.js';
import type { IndexText } from '../../application/index-text.js';
import { TextIndexUnavailableError } from '../../application/ports.js';
import { OUTAGE_PAUSE_MS } from '../pausing.worker.js';
import type { IndexJob } from './search-index.queue.js';
import { SearchIndexWorker } from './search-index.worker.js';

// what BullMQ's job does to put itself back
const moveToWait = vi.fn(async () => 0);
const key = {
  hash: sha256('%PDF lecture'),
  processor: PluginName.parse('office-text'),
  version: 1,
};
const job = {
  id: 'job-1',
  data: { key },
  moveToWait,
} as unknown as Job<IndexJob>;

// a text's or a record's
type Run = (what: unknown) => Promise<void>;

// a worker whose jobs fail with what `run` throws, the database up or down,
// in a process of `role`, which runs the workers unless it's an api one
function worker(run: Run, database: 'up' | 'down' = 'up', role = 'all') {
  const health = {
    pingCheck: () => ({
      withTimeout: async () => ({ database: { status: database } }),
    }),
  } as unknown as PrismaHealthIndicator;
  const queue = { rateLimit: vi.fn(async () => {}) };
  const settings = roleSettings.parse({ APP_ROLE: role });
  const w = new SearchIndexWorker(
    { run } as unknown as IndexText,
    { run } as unknown as IndexRecord,
    health,
    {} as PrismaService,
    queue as unknown as Queue<IndexJob>,
    settings,
  );
  // the BullMQ worker Nest would have made for it
  const close = vi.fn(async () => {});
  if (settings.worker) Object.defineProperty(w, 'worker', { value: { close } });
  return { worker: w, queue, close };
}

const away = async () => {
  throw new TextIndexUnavailableError('connect ECONNREFUSED');
};

describe('SearchIndexWorker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    moveToWait.mockClear();
  });

  it('has no worker to close in an api process, which registers none', async () => {
    const { worker: w } = worker(away, 'up', 'api');
    await expect(w.onModuleDestroy()).resolves.toBeUndefined();
  });

  it('waits out the index being away without spending an attempt', async () => {
    const { worker: w, queue } = worker(away);

    await expect(w.process(job)).rejects.toBeInstanceOf(RateLimitError);
    expect(queue.rateLimit).toHaveBeenCalledWith(OUTAGE_PAUSE_MS);
  });

  it('waits out the database being away', async () => {
    const { worker: w, queue } = worker(async () => {
      throw new Error('connection is closed');
    }, 'down');

    await expect(w.process(job)).rejects.toBeInstanceOf(RateLimitError);
    expect(queue.rateLimit).toHaveBeenCalledWith(OUTAGE_PAUSE_MS);
  });

  it("lets the job's own failure spend an attempt", async () => {
    const { worker: w, queue } = worker(async () => {
      throw new Error('index exists with another mapping');
    });

    await expect(w.process(job)).rejects.toThrow('another mapping');
    expect(queue.rateLimit).not.toHaveBeenCalled();
  });

  it('logs an error once the pauses in a row reach twenty, a warning before', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const { worker: w } = worker(away);

    for (let i = 0; i < 20; i++) await w.process(job).catch(() => {});

    expect(warn).toHaveBeenCalledTimes(19);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('counts the pauses anew after a job goes through', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    let fails = true;
    const { worker: w } = worker(() => (fails ? away() : Promise.resolve()));

    for (let i = 0; i < 19; i++) await w.process(job).catch(() => {});
    fails = false;
    await w.process(job);
    fails = true;
    await w.process(job).catch(() => {});

    expect(error).not.toHaveBeenCalled();
  });
});
