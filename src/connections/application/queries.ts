import { Command, Query } from '@nestjs/cqrs';
import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { Manifest, RunGrant } from '@app/connector-kit';
import type { ConnectionStatus } from '../domain/connection.js';
import type { ConnectorTransportKind } from '../domain/connector.js';
import type {
  CourseKey,
  CourseMode,
  CourseSetting,
} from '../domain/course-settings.js';
import type { CoursePlacement } from '../domain/course-placements.js';
import type { OwnerType } from '../domain/owner.js';
import type { ConnectionView, GroupConnectionView } from './views.js';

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
}

// the user's own connections and their groups' (connectors-v3.md, §3)
export class AccessibleConnectionsQuery extends Query<AccessibleConnection[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

// the connections of the user's groups, as a member sees them
export class GroupConnectionsQuery extends Query<GroupConnectionView[]> {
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

// The modes a user set their courses' top items to (CourseSettings), by
// their (space, key): which are the user's to set isn't checked here,
// access says so, as it says the default of one with no row. A mode
// changes no access (README, Course modes).

// sorted by space, then key
export class CourseSettingsOfQuery extends Query<CourseSetting[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

export class SetCourseModeCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly courses: readonly CourseKey[],
    public readonly mode: CourseMode,
  ) {
    super();
  }
}

// back to the default of how each is read
export class ResetCourseModeCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly courses: readonly CourseKey[],
  ) {
    super();
  }
}

// The courses a user shows in others for themselves (CoursePlacements),
// by the (space, key) of the top item placed: which are the user's to
// place, and where, isn't checked here, access says so, as it says which
// of them hold. A placement changes no access (README, Course placement).

// sorted by space, then key
export class CoursePlacementsOfQuery extends Query<CoursePlacement[]> {
  constructor(public readonly userId: string) {
    super();
  }
}

// one placed already moves
export class SetCoursePlacementCommand extends Command<void> {
  constructor(
    public readonly userId: string,
    public readonly placement: CoursePlacement,
  ) {
    super();
  }
}

// changed false if it was placed nowhere
export class RemoveCoursePlacementCommand extends Command<{
  changed: boolean;
}> {
  constructor(
    public readonly userId: string,
    public readonly top: CourseKey,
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
