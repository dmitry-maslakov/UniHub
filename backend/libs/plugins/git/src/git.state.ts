import { z } from 'zod';

// What a connection's run keeps for the next (plan step 14): the set its
// repository was last read as, by the repository's key. The cheap signal
// that nothing changed: a branch still where it was, listed alike, is the
// set the connection already reads. Nothing else: no files, no dates, as
// the hub dedups by content ids and sets.
const State = z.record(z.string(), z.string());
export type State = z.infer<typeof State>;

// a shape that isn't this one counts as none
export const stateOf = (saved: unknown): State => {
  const parsed = State.safeParse(saved);
  return parsed.success ? parsed.data : {};
};
