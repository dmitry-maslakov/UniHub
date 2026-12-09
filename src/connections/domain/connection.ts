import { randomUUID } from 'node:crypto';
import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { spaceOf, type ConnectorEntry } from './connector.js';
import type { Owner } from './owner.js';

// active: runs; rejected: the source refused its credential (or it
// expired), its access closed till it's configured again; disabled: off
export type ConnectionStatus = 'active' | 'rejected' | 'disabled';

export interface ConnectionState {
  id: string;
  connectorId: string;
  kind: string;
  owner: Owner;
  label: string;
  // what the connector settled, not secret; shown to its owner
  settings: JsonObject;
  status: ConnectionStatus;
  expiresAt: Date | null;
  // the source's own id of the account, when the connector names one: the
  // same account twice for one owner is one connection
  identity: string | null;
  space: string;
  // goes up whenever who reads through it may have changed, for caches of
  // access
  epoch: number;
  createdAt: Date;
}

// What Configure settles (ConfigureDone), checked
export interface Configured {
  label: string;
  settings: JsonObject;
  secrets: JsonObject;
  identity: string | null;
  expiresAt: Date | null;
}

// A connection (connectors-v3.md, §2): a connector's kind, its owner, the
// settings and secrets Configure settled, and how it stands. Its secrets
// are sealed apart from it (SecretsVault), with its settings, so neither
// can be changed without the vault's keys.
export class Connection {
  private constructor(private state: ConnectionState) {}

  static restore(state: ConnectionState) {
    return new Connection({ ...state });
  }

  // a new connection of the connector's kind for the owner; its space is
  // the connector's, or its own for a personal connector
  static create(
    connector: ConnectorEntry,
    kind: string,
    owner: Owner,
    configured: Configured,
    now: Date,
  ) {
    const id = randomUUID();
    return new Connection({
      id,
      connectorId: connector.id,
      kind,
      owner,
      label: configured.label,
      settings: configured.settings,
      status: 'active',
      expiresAt: configured.expiresAt,
      identity: configured.identity,
      space: spaceOf(connector, id),
      epoch: 0,
      createdAt: now,
    });
  }

  get id() {
    return this.state.id;
  }

  get owner() {
    return this.state.owner;
  }

  get snapshot(): Readonly<ConnectionState> {
    return this.state;
  }

  // Configured again by its owner (a new token, other settings): active
  // again, with what was settled now. Who reads through it may have
  // changed (a rejected one reads again), so its epoch goes up.
  reconfigure(configured: Configured) {
    this.state = {
      ...this.state,
      label: configured.label,
      settings: configured.settings,
      identity: configured.identity,
      expiresAt: configured.expiresAt,
      status: 'active',
      epoch: this.state.epoch + 1,
    };
  }

  // A configuration of another account of the source than this one's: its
  // items are that account's, so it can't take this one's place
  isOtherAccount(configured: Configured) {
    return (
      this.state.identity !== null &&
      configured.identity !== null &&
      this.state.identity !== configured.identity
    );
  }

  // the source refused its credential (a run's Fail(auth)): its access
  // closes till it's configured again
  reject() {
    if (this.state.status === 'rejected') return;
    this.state = {
      ...this.state,
      status: 'rejected',
      epoch: this.state.epoch + 1,
    };
  }

  // read through now: active, and not past the expiry the source told
  readableAt(now: Date) {
    const { status, expiresAt } = this.state;
    return status === 'active' && (!expiresAt || expiresAt > now);
  }
}

// Connections as they're kept, with their sealed secrets (null for one
// with none)
export abstract class ConnectionRepository {
  abstract find(id: string): Promise<Connection | null>;
  abstract ofOwner(owner: Owner): Promise<Connection[]>;
  // the connections of these owners, for who reads through them
  abstract ofOwners(owners: readonly Owner[]): Promise<Connection[]>;
  // every connection a group owns, for admins
  abstract ofGroups(): Promise<Connection[]>;
  abstract ofKind(
    connectorId: string,
    kind: string,
    owner: Owner,
  ): Promise<Connection[]>;
  abstract byIdentity(
    connectorId: string,
    owner: Owner,
    identity: string,
  ): Promise<Connection | null>;
  abstract sealedOf(id: string): Promise<string | null>;
  // a connector's connections, oldest first
  abstract ofConnector(connectorId: string): Promise<Connection[]>;
  // what the connection's last finished run saved (runs write it), null
  // for none
  abstract stateOf(id: string): Promise<JsonValue | null>;
  // with its sealed secrets in the same transaction; null drops them
  abstract save(connection: Connection, sealed: string | null): Promise<void>;
  // the status and epoch alone
  abstract saveStatus(connection: Connection): Promise<void>;
  // with all that hangs off it: secrets, links, sets, subscriptions, runs
  abstract remove(id: string): Promise<void>;
}
