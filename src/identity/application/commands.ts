import { Command } from '@nestjs/cqrs';

export interface GroupData {
  slug: string;
  name: string;
  emailDomains: readonly string[];
}

// Groups, set by admins (@Roles at the route), so these name no actor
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
