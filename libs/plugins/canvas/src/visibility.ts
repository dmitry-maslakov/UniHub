import type { Json } from '@app/plugin-sdk';

// What Canvas answers is as things stand for the token's user, and it all
// lands on the user's link (dates of a section, an assignment only they
// have). What says how the user stands (read or not, their submission, how
// far they got through a module) would change a link between two runs for
// nothing, and a post's text is every string it holds: it stays out.

// The user's own state: read or not, subscribed, what they may do, locked
// for them, their submission, how far they got through a module (its
// state and completed_at, an item's completion_requirement.completed).
const PER_USER = new Set([
  'read_state',
  'unread_count',
  'subscribed',
  'subscription_hold',
  'user_can_see_posts',
  'permissions',
  'locked_for_user',
  'lock_explanation',
  'lock_info',
  'hidden_for_user',
  'submission',
  'state',
  'completed_at',
  'completed',
]);

// a file's download link carries its verifier, a key to the file
const keyToFile = (key: string, value: unknown) =>
  (key === 'url' || key.endsWith('_url')) &&
  typeof value === 'string' &&
  /[?&]verifier=/.test(value);

// what Canvas answered, as a thing's meta: everything but the above, at
// any depth
export const raw = (answer: object): Json =>
  JSON.parse(JSON.stringify(answer), (key, value: unknown) =>
    PER_USER.has(key) || keyToFile(key, value) ? undefined : value,
  ) as Json;
