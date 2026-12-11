import type { Job, JobsOptions, Queue } from 'bullmq';

// How the same work is kept from being queued twice. BullMQ keeps a job's
// own id and its deduplication id apart: the custom id lasts as long as the
// queue keeps the job (its removeOnComplete and removeOnFail), the
// deduplication one until it's done or failed.

// Both, so neither queues what the other has waiting or running: dropped
// while the same work waits or runs, and then while the queue keeps it.
export const once = (id: string) =>
  ({ jobId: id, deduplication: { id } }) satisfies JobsOptions;

// A reconcile's: BullMQ runs every job of no priority before any with one,
// so what a change queues (a file just uploaded) never waits behind a
// backfill of thousands
export const RECONCILE_PRIORITY = 10;

// Dropped only while the same work waits or runs, so a job that finished or
// failed doesn't keep it from being queued again. A reconcile's, so after
// the jobs of changes.
export const again = (id: string) =>
  ({
    deduplication: { id },
    priority: RECONCILE_PRIORITY,
  }) satisfies JobsOptions;

// A change's job (once(id)) that met a reconcile's of the same work, waiting
// under the same deduplication id: BullMQ answers that one and keeps its
// priority, so it's moved ahead, where the change's would have been. One
// that started meanwhile is left as it is.
export async function ahead(
  queue: Pick<Queue, 'getJob'>,
  id: string,
  queued: Pick<Job, 'id'>,
) {
  if (queued.id === undefined || queued.id === id) return;
  const job = await queue.getJob(queued.id);
  if (!job?.priority) return;
  await job.changePriority({ priority: 0 }).catch(() => undefined);
}
