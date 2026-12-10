import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { usePrevious } from '@mantine/hooks';
import { coursesQuery } from '@/entities/course';
import { isUploadsOnly } from '@/entities/upload';
import {
  firstRunOf,
  latestOf,
  needsAttention,
  runsQuery,
  whileFirstRun,
} from '@/entities/run';
import { api } from '@/shared/api';

const withoutUploads = <C extends Parameters<typeof isUploadsOnly>[0]>(
  courses: C[],
) => courses.filter((course) => !isUploadsOnly(course));

// The user's courses (not their folders of uploads), and the connection read for the first time, if one is
// (it has had one run, and it goes on): the courses asked for again every
// 30 s while it is (`connectionsPending` until the connections and their runs
// have answered), and once more as it ends, so what it found shows without a
// reload
export function useMyCourses() {
  const connections = useQuery(api.queryOptions('get', '/api/me/connections'));
  const runs = useQueries({
    queries: (connections.data ?? []).map(({ id }) => runsQuery(id)),
  });
  const runsOf = (id: string) =>
    runs[(connections.data ?? []).findIndex((c) => c.id === id)]?.data;
  const syncing = firstRunOf(connections.data, runsOf);
  const courses = useQuery({
    ...coursesQuery(),
    // a folder of the user's uploads is no course: My files lists it
    select: withoutUploads,
    refetchInterval: whileFirstRun(syncing),
  });
  const wasSyncing = usePrevious(syncing !== undefined);
  const { refetch } = courses;
  useEffect(() => {
    if (wasSyncing && !syncing) void refetch();
  }, [wasSyncing, syncing, refetch]);
  // the connections whose last run is going or didn't go well
  const attention = (connections.data ?? []).filter(({ id }) => {
    const latest = latestOf(runsOf(id));
    return latest !== undefined && needsAttention(latest);
  });
  return {
    courses,
    syncing,
    attention,
    connectionsPending:
      connections.isPending || runs.some(({ isPending }) => isPending),
  };
}
