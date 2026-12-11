import { Command } from '@nestjs/cqrs';

// Who reads which course, by catalog's course id; `changed` is false when
// the user already had it, or didn't. Only admins call these (@Roles at the
// route), so they name no actor.
export abstract class CourseAccessCommand extends Command<{
  changed: boolean;
}> {
  constructor(
    public readonly userId: string,
    public readonly courseId: string,
  ) {
    super();
  }
}

export class GrantCourseAccessCommand extends CourseAccessCommand {}

export class RevokeCourseAccessCommand extends CourseAccessCommand {}

export interface GroupData {
  slug: string;
  name: string;
  emailDomains: readonly string[];
}

// Groups, set by admins (@Roles at the route), so these name no actor. Each
// one that changes who is in a group ends before the next request reads
// the old membership (GroupEpoch).
export class CreateGroupCommand extends Command<{ id: string }> {
  constructor(public readonly data: GroupData) {
    super();
  }
}

export class UpdateGroupCommand extends Command<void> {
  constructor(
    public readonly groupId: string,
    public readonly data: Partial<Pick<GroupData, 'name' | 'emailDomains'>>,
  ) {
    super();
  }
}

export class DeleteGroupCommand extends Command<void> {
  constructor(public readonly groupId: string) {
    super();
  }
}

// `changed` is false when the user was a manual member already, or wasn't
export abstract class GroupMemberCommand extends Command<{
  changed: boolean;
}> {
  constructor(
    public readonly groupId: string,
    public readonly userId: string,
  ) {
    super();
  }
}

export class AddMemberCommand extends GroupMemberCommand {}

export class RemoveMemberCommand extends GroupMemberCommand {}

// A user's email, its verification or their ban changed, which can change
// the groups they are in; sent by Better Auth's hook, and done before the
// change answers.
export class UserStandingChangedCommand extends Command<void> {
  constructor(public readonly userId: string) {
    super();
  }
}

// A user's school emails (emails.ts), by the user themselves: a code sent
// to the address added (again), the address verified by it, or removed.
// One verified or removed changes the groups they are in before it answers.
export interface EmailDto {
  email: string;
  // null while it waits for its code
  verifiedAt: Date | null;
  // until when the code sent holds, null when none does
  codeExpiresAt: Date | null;
}

export class AddEmailCommand extends Command<EmailDto> {
  constructor(
    public readonly userId: string,
    public readonly email: string,
  ) {
    super();
  }
}

export class VerifyEmailCommand extends Command<EmailDto> {
  constructor(
    public readonly userId: string,
    public readonly email: string,
    public readonly code: string,
  ) {
    super();
  }
}

export class RemoveEmailCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly email: string,
  ) {
    super();
  }
}
