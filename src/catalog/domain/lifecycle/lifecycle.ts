const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface LifecycleLimits {
  insuranceDays: number;
  gcGraceHours: number;
}

// the times before which a thing is old enough to go
export interface Cutoffs {
  // a link or a set of a connection that no full list confirmed since
  // (connectors-v3.md, §7, the insurance)
  insurance: Date;
  // what nothing names, kept this long yet
  grace: Date;
}

export const cutoffs = (
  now: Date,
  { insuranceDays, gcGraceHours }: LifecycleLimits,
): Cutoffs => ({
  insurance: new Date(now.getTime() - insuranceDays * DAY),
  grace: new Date(now.getTime() - gcGraceHours * HOUR),
});

// a member of an archive's tree, by the content it holds and the archive's
export interface Archived {
  content: string;
  // the hash of the container whose tree lists it
  root: string;
}

// What of `candidates` nothing refers to any longer, bytes and what was made
// of them: a hash that no ContentRef holds (`held`), and that no member of
// an archive holds whose own bytes a ContentRef holds (`rootsHeld`). A
// member of an archive nobody holds any more doesn't count, so its bytes go
// with it. The archives' trees are flat (a container in one is opened in the
// same walk), so one step up is all there is.
export function unreferenced(
  candidates: readonly string[],
  held: ReadonlySet<string>,
  archived: readonly Archived[],
  rootsHeld: ReadonlySet<string>,
): string[] {
  const inArchive = new Set(
    archived.filter(({ root }) => rootsHeld.has(root)).map((a) => a.content),
  );
  return [...new Set(candidates)].filter(
    (hash) => !held.has(hash) && !inArchive.has(hash),
  );
}
