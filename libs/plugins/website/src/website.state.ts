import { z } from 'zod';

// What a run keeps for the next: each page it has read or tried, by pathname.
// The hub's state is small (64 KiB), so an entry says only what the next run
// needs to know before it asks the site; what the hub holds (the documents a
// page has, whether a document is there) it keeps as links, not here.
const PageState = z.object({
  // the sitemap's lastmod it was read at
  m: z.string().nullable(),
  // the day it was read, in UTC days since the epoch; 0 for a page not read
  // yet
  d: z.number().int(),
  // its post was sent (a page that was kept is not dropped on one look)
  k: z.boolean().optional(),
  // how many days in a row it looked gone or wrong, not yet confirmed
  b: z.number().int().optional(),
  // the day it last failed or looked wrong: not tried again that day
  a: z.number().int().optional(),
});
export type PageState = z.infer<typeof PageState>;

const State = z.object({
  v: z.literal(1),
  pages: z.record(z.string(), PageState),
});
export type State = z.infer<typeof State>;

// a page not read yet
export const unread = (): PageState => ({ m: null, d: 0 });

// a shape that isn't this one counts as none
export const stateOf = (saved: unknown): State => {
  const parsed = State.safeParse(saved);
  return parsed.success ? parsed.data : { v: 1, pages: {} };
};

// The hub refuses a state over 64 KiB (as it writes JSON, a little more than
// JSON.stringify does), which would fail every run of a big site for good.
// Past this, the pages read longest ago are forgotten: they come due as
// pages never read, and a forgotten page the sitemap drops is left to the
// next full read of the section.
export const MAX_STATE_BYTES = 56_000;

// the pages dropped from `state` to fit, oldest read first
export function fit(state: State, limit = MAX_STATE_BYTES): number {
  let size = Buffer.byteLength(JSON.stringify(state));
  if (size <= limit) return 0;
  const oldest = Object.entries(state.pages).sort(
    ([a, x], [b, y]) => x.d - y.d || (a < b ? -1 : 1),
  );
  let dropped = 0;
  for (const [path, page] of oldest) {
    if (size <= limit) break;
    size -= Buffer.byteLength(JSON.stringify({ [path]: page })) - 1;
    delete state.pages[path];
    dropped++;
  }
  return dropped;
}
