import type { Schemas } from '@/shared/api';

type OwnGroup = Schemas['OwnGroupResponse'];

// The groups to name in the hint to add a school email: the ones that take
// members by email, for someone in no group at all but everyone's. None
// for a member of any group: they read what one gives already.
export function hintGroups(groups: readonly OwnGroup[]) {
  if (groups.some((group) => group.member)) return [];
  return groups.filter((group) => group.emailDomains.length > 0);
}

const KEY = 'unihub.schoolEmailHint.dismissed';

// whether the user closed the hint on this browser
export function readDismissed() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function writeDismissed() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // the hint comes back next time, no more
  }
}
