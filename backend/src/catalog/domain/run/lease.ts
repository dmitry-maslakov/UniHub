// Who downloads bytes the hub doesn't have yet (connectors-v3.md, §4): Have
// answers "missing" to the one run that takes the lease, "downloading" to
// the others while it holds. The lease holds 10 minutes and is renewed
// while the upload goes on, so a downloader that died frees it in 10.

export const LEASE_MS = 10 * 60 * 1000;
// an upload renews its lease at most this often
export const RENEW_MS = 30 * 1000;

export type ContentAnswer = 'have' | 'missing' | 'downloading';

export interface Lease {
  runId: string | null;
  until: Date | null;
}

// whether a run may take the lease (or keep its own): it's free, run out,
// or the run's already
export const leaseFree = (lease: Lease, runId: string, now: Date) =>
  lease.runId === runId || !lease.until || lease.until <= now;

export const leaseUntil = (now: Date) => new Date(now.getTime() + LEASE_MS);
