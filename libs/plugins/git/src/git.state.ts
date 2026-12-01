import { z } from 'zod';

// What an account's run keeps for the next, by repository (its address).

const FileState = z.object({
  // the blob, its size, and the date it was first seen at (ms): kept while
  // the blob is, so a commit doesn't make a new version of every file
  o: z.string(),
  s: z.number().int(),
  at: z.number().int(),
});

const RepoState = z.object({
  // the commit the account's view of it shows
  head: z.string(),
  // its files sent, by path
  files: z.record(z.string(), FileState),
  // its README's path, sent as a post; none for none
  readme: z.string().nullable(),
  // every file the hub asked for has been sent: an unchanged head has
  // nothing more to send
  done: z.boolean(),
});
export type RepoState = z.infer<typeof RepoState>;

const State = z.object({
  v: z.literal(1),
  repos: z.record(z.string(), RepoState),
});
export type State = z.infer<typeof State>;

// a shape that isn't this one counts as none
export const stateOf = (saved: unknown): State => {
  const parsed = State.safeParse(saved);
  return parsed.success ? parsed.data : { v: 1, repos: {} };
};
