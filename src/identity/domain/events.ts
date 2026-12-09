// What identity tells the other modules, on the EventBus: a user is gone,
// deleted by an admin, so what they keep of the user goes too. Sent once
// Better Auth has committed the delete.
export class UserDeletedEvent {
  constructor(readonly userId: string) {}
}

// Who is in which group may have changed (a member added or removed, a
// group's rule or its end): whoever keeps what a membership decided drops
// it. The access cache is cut already, by the epoch, before this is sent.
export class GroupMembershipChangedEvent {
  constructor(
    readonly groupId: string,
    // the user whose membership changed; null when a rule's did, for
    // everyone it takes or took. groupId is ALL_GROUP when a user's email
    // or ban changed: any of their groups may have.
    readonly userId: string | null,
  ) {}
}
