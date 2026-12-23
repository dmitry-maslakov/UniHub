import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { Manifest } from '@app/connector-kit';
import type { ConnectionStatus } from '../domain/connection.js';
import type { ConnectorTransportKind } from '../domain/connector.js';
import type { OwnerType } from '../domain/owner.js';

// What the other modules read of connections, in shapes of their own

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

// a connector as runs need it: how it's reached, how far it's trusted, and
// what it last described (who starts its runs, how they reach it, the top
// item type); null till it has
export interface RunConnector {
  id: string;
  transport: ConnectorTransportKind;
  trusted: boolean;
  manifest: Manifest | null;
}

// a connection of a connector, as the connector may see it: no secrets, no
// owner (connectors-v3.md, §8, Connections)
export interface ConnectionSummary {
  id: string;
  kind: string;
  settings: JsonObject;
  status: ConnectionStatus;
}

// A user's one connection of a perUser connector, as a part of the hub
// that writes to it for them (uploads) needs it: its id and its space
export interface OwnConnection {
  id: string;
  space: string;
}
