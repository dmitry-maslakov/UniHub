// What connections tell the other modules, on the EventBus.

// A connection is gone, with its links, sets and subscriptions (the
// database's cascade): what was read through it alone may go too
export class ConnectionRemovedEvent {
  constructor(
    readonly connectionId: string,
    readonly space: string,
  ) {}
}

// An external connector described itself (Describe, Announce), its
// manifest saved: how its runs go may have changed with it (runs)
export class ConnectorAnnouncedEvent {
  constructor(readonly connectorId: string) {}
}

// A run of the connection is asked for: it was just configured, or its
// owner asks for one now (runs)
export class RunRequestedEvent {
  constructor(
    readonly connectionId: string,
    readonly trigger: 'configure' | 'manual',
  ) {}
}
