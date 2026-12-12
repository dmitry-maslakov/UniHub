import { Query } from '@nestjs/cqrs';
import type { Standing } from '../domain/standing.js';
import type { EmailDto } from './commands.js';

// where a user stands now (Standing): admin, banned, or a reader;
// UnknownUserError for an id no user has
export class StandingQuery extends Query<Standing> {
  constructor(public readonly userId: string) {
    super();
  }
}

// whether the user may do what only admins may, now: an admin, not banned;
// UnknownUserError for an id no user has
export class IsAdminQuery extends Query<boolean> {
  constructor(public readonly userId: string) {
    super();
  }
}

// the groups the user is in now, by id, `all` among them: the manual ones
// and those whose email rule takes them; none for a banned user;
// UnknownUserError for an id no user has
export class GroupsOfUserQuery extends Query<string[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

// The part of the access cache's key that stands for group membership: it
// changes with any membership, a ban included (see GroupEpoch)
export class GroupEpochQuery extends Query<number> {}

export interface GroupDto {
  id: string;
  slug: string;
  name: string;
  emailDomains: string[];
}

// the groups made, by name; `all` isn't one of them
export class ListGroupsQuery extends Query<GroupDto[]> {}

export interface GroupMemberDto {
  userId: string;
  name: string;
  email: string;
  source: 'manual' | 'rule';
}

// a page of a group's members by email; GroupNotFoundError for no such group
export class ListGroupMembersQuery extends Query<GroupMemberDto[]> {
  constructor(
    public readonly groupId: string,
    public readonly limit: number,
    public readonly offset: number,
  ) {
    super();
  }
}

// the user's school emails, waiting and verified, oldest first
export class ListEmailsQuery extends Query<EmailDto[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

export interface OwnGroupDto {
  id: string;
  name: string;
  emailDomains: string[];
  member: boolean;
}

// The groups that concern a user, by name: the ones they are in; for
// someone in none, the ones that take members by email instead, so the web
// app can tell them which school email would put them in one. `all` isn't
// one of them.
export class OwnGroupsQuery extends Query<OwnGroupDto[]> {
  constructor(public readonly userId: string) {
    super();
  }
}
