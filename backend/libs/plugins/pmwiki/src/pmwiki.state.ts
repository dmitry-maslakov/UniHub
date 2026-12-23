import { z } from 'zod';

// What a connection keeps for its next run: one wiki, so one state, within
// the hub's 64 KiB. Nothing of what the hub holds: only what a run can't
// tell without asking the site again.

const CourseState = z.object({
  // the name its index gave it, as last sent: a course is due when it changes
  n: z.string(),
  // what its page's last change said when it was read, and the day; 0 for
  // not yet, or due again (files it didn't get through)
  m: z.string().nullable(),
  d: z.number().int(),
  // the day it last failed: not tried again that day
  a: z.number().int().optional(),
});
export type CourseState = z.infer<typeof CourseState>;

const State = z.object({
  v: z.literal(2),
  // its title, as its pages last said
  title: z.string(),
  // its page of courses, once its list of pages was read (null for none);
  // left out, to be looked for
  index: z.string().nullable().optional(),
  // what the index's last change said when it was read, and the day; 0 for
  // not yet
  m: z.string().nullable(),
  d: z.number().int(),
  // the day a page its index links couldn't be told: the index is read
  // again the next day
  a: z.number().int().optional(),
  // what the index links, so a read of it asks only of the new: the course
  // page each is (its own address, true where that is the link itself), or
  // null for one that's no page of the wiki, or that the site says isn't
  // there to read (404, 410, robots.txt). A cache: dropped when the state
  // grows too large
  links: z.record(z.string(), z.union([z.string(), z.literal(true), z.null()])),
  // the courses it lists, by the course's key
  courses: z.record(z.string(), CourseState),
});
export type State = z.infer<typeof State>;

export const freshState = (): State => ({
  v: 2,
  title: '',
  m: null,
  d: 0,
  links: {},
  courses: {},
});

// a shape that isn't this one counts as none
export const stateOf = (saved: unknown): State => {
  const parsed = State.safeParse(saved);
  return parsed.success ? parsed.data : freshState();
};

// the hub keeps up to 64 KiB of JSON
const STATE_BUDGET = 60 * 1024;

// Keeps the state within the hub's limit: the links' cache goes first
export function fitted(state: State): State {
  if (JSON.stringify(state).length > STATE_BUDGET) state.links = {};
  return state;
}
