import { Command, Query } from '@nestjs/cqrs';
import type { JsonObject } from '@bufbuild/protobuf';
import type { Manifest } from '@app/connector-kit';
import type { ConnectionStatus } from '../domain/connection.js';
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
}

// NoSuchConnectionError for none of that id
export class RunConnectionQuery extends Query<RunConnection> {
  constructor(public readonly connectionId: string) {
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
