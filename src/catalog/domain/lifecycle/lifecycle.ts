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
