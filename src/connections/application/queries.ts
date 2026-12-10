import { Command, Query } from '@nestjs/cqrs';
import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { Manifest, RunGrant } from '@app/connector-kit';
import type { ConnectionStatus } from '../domain/connection.js';
import type { ConnectorTransportKind } from '../domain/connector.js';
import type { CourseKey } from '../domain/hidden-courses.js';
import type { OwnerType } from '../domain/owner.js';
import type { ConnectionView } from './views.js';

// What the other modules ask of connections.

// a connection a user reads through, as access needs it
export interface AccessibleConnection {
  id: string;
  connectorId: string;
  space: string;
  ownerType: OwnerType;
  // read through now: active, not past the expiry the source told
  readable: boolean;
  // goes up whenever who reads through it may have changed
  epoch: number;
  // a group's the user subscribed to, for a search's default scope
  subscribed: boolean;
}

// the user's own connections and their groups' (connectors-v3.md, §3)
export class AccessibleConnectionsQuery extends Query<AccessibleConnection[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

// the user's own connections
export class ConnectionsOfUserQuery extends Query<ConnectionView[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

// a connection as a run gets it: its settings, its secrets open, its state
export interface RunConnection {
  id: string;
  connectorId: string;
  kind: string;
  space: string;
  trusted: boolean;
  ownerType: OwnerType;
  status: ConnectionStatus;
  expiresAt: Date | null;
  settings: JsonObject;
  secrets: JsonObject;
  // what its last finished run saved, null for none
  state: JsonValue | null;
}

// NoSuchConnectionError for none of that id
export class RunConnectionQuery extends Query<RunConnection> {
  constructor(public readonly connectionId: string) {
    super();
  }
}

// a connector as runs need it: how it's reached, how far it's trusted, and
// what it last described (who starts its runs, how they reach it, the top
// item type); null till it has
export interface RunConnector {
  id: string;
  transport: ConnectorTransportKind;
  trusted: boolean;
  // its sync runs confirm its links: false for one with none
  confirms: boolean;
  manifest: Manifest | null;
}

export class ConnectorsQuery extends Query<RunConnector[]> {}

// null for no connector of that name
export class ConnectorQuery extends Query<RunConnector | null> {
  constructor(public readonly connectorId: string) {
    super();
  }
}

// a connection of a connector, as the connector may see it: no secrets, no
// owner (connectors-v3.md, §8, Connections)
export interface ConnectionSummary {
  id: string;
  kind: string;
  settings: JsonObject;
  status: ConnectionStatus;
}

export class ConnectionsOfConnectorQuery extends Query<ConnectionSummary[]> {
  constructor(public readonly connectorId: string) {
    super();
  }
}

// starts a run the hub assigned at a push connector (Sync), through its
// transport; ConnectorUnavailableError when it can't be reached
export class PushRunCommand extends Command<void> {
  constructor(
    public readonly connectorId: string,
    public readonly grant: RunGrant,
  ) {
    super();
  }
}

// the external connector a key is of, null for one that isn't any's
export class ConnectorOfKeyQuery extends Query<string | null> {
  constructor(public readonly key: string) {
    super();
  }
}

// what an external connector says it is (Describe, Announce)
export class AnnounceManifestCommand extends Command<void> {
  constructor(
    public readonly connectorId: string,
    public readonly manifest: Manifest,
  ) {
    super();
  }
}

// the source refused the connection's credential (a run's Fail(auth))
export class RejectConnectionCommand extends Command<void> {
  constructor(public readonly connectionId: string) {
    super();
  }
}

// The courses a user hides from their own list (HiddenCourses), by their
// (space, key): which are the user's to hide isn't checked here, access
// says so. Hiding changes no access.

// sorted by space, then key
export class HiddenCoursesOfQuery extends Query<CourseKey[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

export class HideCoursesCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly courses: readonly CourseKey[],
  ) {
    super();
  }
}

export class UnhideCoursesCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly courses: readonly CourseKey[],
  ) {
    super();
  }
}

// A user's one connection of a perUser connector, as a part of the hub
// that writes to it for them (uploads) needs it: its id and its space
export interface OwnConnection {
  id: string;
  space: string;
}

// theirs, null for none yet
export class OwnConnectionQuery extends Query<OwnConnection | null> {
  constructor(
    public readonly userId: string,
    public readonly connectorId: string,
  ) {
    super();
  }
}

// theirs, made on first use (OwnConnections): one however many ask at once
export class EnsureOwnConnectionCommand extends Command<OwnConnection> {
  constructor(
    public readonly userId: string,
    public readonly connectorId: string,
  ) {
    super();
  }
}
