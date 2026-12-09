import type { Schemas } from '@/shared/api';

export type Run = Schemas['RunResponse'];

// How often a run still going is asked for again, and how often the courses
// are while a connection's first run goes on
export const RUN_POLL_MS = 5_000;
export const FIRST_RUN_COURSES_POLL_MS = 30_000;
// the runs a connection's history shows
export const HISTORY_LENGTH = 10;

export const isActive = ({ status }: Run) =>
  status === 'queued' || status === 'running';

// the runs come newest first
export const latestOf = (runs?: readonly Run[]) => runs?.[0];

// whether the connection has had no run but the one now going: its
// courses aren't read yet
export const isFirstRun = (runs?: readonly Run[]) =>
  runs?.length === 1 && isActive(runs[0]!);

// a query's refetchInterval for a connection's runs: while one is going
export const whileRunning = (runs?: readonly Run[]) => {
  const latest = latestOf(runs);
  return latest && isActive(latest) ? RUN_POLL_MS : false;
};

// What a running run has sent, as a share of what its connector expects, 0
// to 100; none while the connector gives no estimate
export function progressOf(run: Run): number | null {
  if (!run.expected || run.expected <= 0) return null;
  return Math.min(100, Math.round((run.upserts / run.expected) * 100));
}

// a run worth telling the user of: going, partial or failed
export const needsAttention = (run: Run) =>
  isActive(run) || run.status === 'partial' || run.status === 'failed';

// the source refused the credential: the user connects it again
export const needsReconnect = ({ failCode }: Run) => failCode === 'auth';

type Connection = { id: string; label: string };

// The connection read for the first time, if one is: it has one run, and
// it is going
export const firstRunOf = <T extends Connection>(
  connections: readonly T[] | undefined,
  runsOf: (id: string) => readonly Run[] | undefined,
) => connections?.find(({ id }) => isFirstRun(runsOf(id)));

// a courses query's refetchInterval: every 30 s while a first run goes on
export const whileFirstRun = (first: unknown) =>
  first ? FIRST_RUN_COURSES_POLL_MS : false;
