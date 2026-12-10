import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { coursesQuery } from '@/entities/course/@x/upload';
import { courseFilesQuery } from '@/entities/file/@x/upload';
import { courseItemsQuery } from '../api/course-items';
import { myFilesOf } from '../lib/my-files';
import { ownFoldersOf } from '../lib/own';

// The user's uploads, folders and files, read through the courses they're
// in (README, Uploads): `query` for QueryState, its data the tree once the
// courses and each one's items and files have answered; `capped` when a
// course held more than is read of it (2,000 of each)
export function useMyFiles() {
  const courses = useQuery(coursesQuery());
  const holding = useMemo(
    () => (courses.data ?? []).filter((c) => ownFoldersOf(c).length > 0),
    [courses.data],
  );
  const items = useQueries({
    queries: holding.map(({ slug }) => courseItemsQuery(slug)),
  });
  const files = useQueries({
    queries: holding.map(({ slug }) => courseFilesQuery(slug)),
  });
  const parts = [courses, ...items, ...files];
  const ready = parts.every(({ isSuccess }) => isSuccess);
  // cheap beside the reads: worked out again each render
  const at = (slug: string) => holding.findIndex((c) => c.slug === slug);
  const data = ready
    ? myFilesOf(
        holding,
        (slug) => items[at(slug)]?.data?.items ?? [],
        (slug) => files[at(slug)]?.data?.files ?? [],
      )
    : undefined;
  const failed = parts.find(({ isError }) => isError);
  return {
    courses: courses.data,
    // a course past what's read of it: not all the user's files are there
    capped: [...items, ...files].some(({ data }) => data?.capped),
    query: {
      isPending: !ready && !failed,
      isError: failed !== undefined,
      error: failed?.error,
      data,
      refetch: () => Promise.all(parts.map((q) => q.refetch())),
    },
  };
}
