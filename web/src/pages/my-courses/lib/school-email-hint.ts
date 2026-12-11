import type { Schemas } from '@/shared/api';

type OwnGroup = Schemas['OwnGroupResponse'];

// The groups to name in the hint to add a school email: the ones that take
// members by email, for someone in no group at all but everyone's. None
// for a member of any group: they read what one gives already.
export function hintGroups(groups: readonly OwnGroup[]) {
  if (groups.some((group) => group.member)) return [];
  return groups.filter((group) => group.emailDomains.length > 0);
}

// the domains the hint names, each once, as `@domain`
export const hintDomains = (groups: readonly OwnGroup[]) =>
  [...new Set(groups.flatMap((group) => group.emailDomains))].map(
    (domain) => `@${domain}`,
  );

// per user: another signed in on this browser still gets the hint
const keyOf = (userId: string) => `unihub.schoolEmailHint.${userId}.dismissed`;

// whether the user closed the hint on this browser
export function readDismissed(userId: string) {
  try {
    return localStorage.getItem(keyOf(userId)) === '1';
  } catch {
    return false;
  }
}

export function writeDismissed(userId: string) {
  try {
    localStorage.setItem(keyOf(userId), '1');
  } catch {
    // the hint comes back next time, no more
  }
}
