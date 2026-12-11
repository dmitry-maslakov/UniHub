import { ConflictError, InvalidError, NotFoundError } from '@app/kernel';
import type { Ban } from './ban.js';

// The group of everyone: implicit, it has no rows and no members to list.
// Its id is what a connection owned by everyone names as its owner.
export const ALL_GROUP = 'all';

// A set of people only the hub knows (connectors-v3.md, §2). Someone is in
// it when an admin put them there (a manual member), or when their email is
// on one of its domains (the rule).
export class Group {
  constructor(
    readonly id: string,
    readonly slug: string,
    readonly name: string,
    readonly emailDomains: readonly string[],
  ) {}

  // The rule: a verified email on one of the group's domains, exactly, so
  // `ftn.uns.ac.rs` takes none of `x.ftn.uns.ac.rs`. An address nobody has
  // proven theirs could name any domain. The primary email counts once
  // verified, and so does each school email the user confirmed by a code
  // (emails.ts): someone signed up with gmail is in their school's group too.
  matches(person: Person) {
    return verifiedEmailsOf(person).some((email) => {
      const domain = emailDomainOf(email);
      return domain !== null && this.emailDomains.includes(domain);
    });
  }

  // whether it takes members by their email at all
  get byEmail() {
    return this.emailDomains.length > 0;
  }
}

// whom the rule asks about, and a ban asks about
export interface Person {
  email: string;
  emailVerified: boolean;
  // the other addresses the user proved theirs (UserEmail), verified only
  verifiedEmails: readonly string[];
  ban: Ban | null;
}

const verifiedEmailsOf = (person: Person) =>
  person.emailVerified
    ? [person.email, ...person.verifiedEmails]
    : person.verifiedEmails;

export const emailDomainOf = (email: string) => {
  const at = email.lastIndexOf('@');
  return at < 0
    ? null
    : email
        .slice(at + 1)
        .trim()
        .toLowerCase() || null;
};

const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

// `@FTN.uns.ac.rs ` is `ftn.uns.ac.rs`; one that is no domain name, or has
// no dot (a rule on `com` would take everyone), is refused
export const normalizeEmailDomain = (raw: string) => {
  const domain = raw.trim().replace(/^@/, '').toLowerCase();
  if (!DOMAIN.test(domain)) throw new InvalidEmailDomainError(raw);
  return domain;
};

export const normalizeEmailDomains = (raw: readonly string[]) => [
  ...new Set(raw.map(normalizeEmailDomain)),
];

// the slug of a group of a person's or an operator's making: not `all`
export const checkSlug = (slug: string) => {
  if (slug === ALL_GROUP) throw new ReservedGroupError(slug);
  return slug;
};

// The groups someone is in now, by id, the group of everyone first: the
// ones they are a manual member of, and the ones whose rule takes their
// email. A banned user is in none, `all` included.
export function groupIdsOf(
  person: Person,
  groups: readonly Group[],
  manualGroupIds: ReadonlySet<string>,
  now = new Date(),
) {
  if (person.ban?.activeAt(now)) return [];
  const own = groups
    .filter((group) => manualGroupIds.has(group.id) || group.matches(person))
    .map((group) => group.id);
  return [ALL_GROUP, ...own];
}

// What of a user's row the groups they are in depend on: the rule reads the
// email and whether it is verified, a ban empties the list. A change to any
// of them may change someone's membership, though no group was touched; so
// does a school email verified or removed (emails.ts), which is no column of
// the row.
const MEMBERSHIP_FIELDS = ['email', 'emailVerified', 'banned', 'banExpires'];

// whether an update of a user's row, by the names of what it sets, is one
export const affectsMembership = (changed: Record<string, unknown>) =>
  MEMBERSHIP_FIELDS.some((field) => field in changed);

// what an admin sees of a member
export type MemberSource = 'manual' | 'rule';

export abstract class GroupRepository {
  abstract list(): Promise<Group[]>;
  abstract findById(id: string): Promise<Group | null>;
  // GroupSlugTakenError when another group has the slug
  abstract create(data: {
    slug: string;
    name: string;
    emailDomains: readonly string[];
  }): Promise<Group>;
  // null when there is no such group
  abstract update(
    id: string,
    data: { name?: string; emailDomains?: readonly string[] },
  ): Promise<Group | null>;
  // false when there was none; its members go with it
  abstract delete(id: string): Promise<boolean>;
  // false if the user was a manual member already
  abstract addMember(groupId: string, userId: string): Promise<boolean>;
  // false if the user wasn't one
  abstract removeMember(groupId: string, userId: string): Promise<boolean>;
  abstract manualGroupIds(userId: string): Promise<Set<string>>;
  // null for an id no user has
  abstract findPerson(userId: string): Promise<Person | null>;
  // manual members and the users the rule takes, by email
  abstract members(
    group: Group,
    page: { limit: number; offset: number },
  ): Promise<GroupMemberView[]>;
}

export interface GroupMemberView {
  userId: string;
  name: string;
  email: string;
  source: MemberSource;
}

// The number the access cache of what a user may read keys on, with the
// user's id and the connections' own epochs; it is the whole key for groups,
// so no live group list goes in it. It goes up (before the change answers)
// whenever anyone's membership may have changed: a group, its domains or a
// manual member (the admin commands), a user's email, verification or ban
// (Better Auth's user hooks), and a school email of theirs verified or
// removed (the email commands). What the epoch cannot see is time: a ban
// that lapses (banExpires) moves nothing, so a cached entry is also kept for
// a short while only.
export abstract class GroupEpoch {
  abstract current(): Promise<number>;
  abstract bump(): Promise<number>;
}

export class GroupNotFoundError extends NotFoundError {
  readonly reason = 'GROUP_NOT_FOUND';

  constructor(readonly groupId: string) {
    super(`unknown group ${groupId}`);
  }
}

export class GroupSlugTakenError extends ConflictError {
  readonly reason = 'GROUP_SLUG_TAKEN';

  constructor(readonly slug: string) {
    super(`a group has the slug ${JSON.stringify(slug)}`);
  }
}

export class ReservedGroupError extends InvalidError {
  readonly reason = 'GROUP_RESERVED';

  constructor(readonly slug: string) {
    super(`the group ${JSON.stringify(slug)} is everyone: it has no rows`);
  }
}

export class InvalidEmailDomainError extends InvalidError {
  readonly reason = 'INVALID_EMAIL_DOMAIN';

  constructor(value: string) {
    super(`not an email domain: ${JSON.stringify(value.slice(0, 80))}`);
  }
}
