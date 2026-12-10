import {
  OwnerKind,
  type ConnectionKind,
  type Manifest,
} from '@app/connector-kit';
import {
  NoSuchConnectorError,
  NoSuchKindError,
  OwnerNotAllowedError,
} from './errors.js';
import type { Owner, OwnerType } from './owner.js';

// builtin: in the hub's process; grpc: an operator's service; http:
// someone else's, or a user's own
export type ConnectorTransportKind = 'builtin' | 'grpc' | 'http';

// set by the operator (connectors-v3.md, §5): builtin and the operator's
// connectors are trusted, someone else's code is personal
export type ConnectorTrust = 'trusted' | 'personal';

// A connector the hub knows of, by its name. Its manifest is what it last
// described or announced, null till it has: a connector with none makes
// no connections. A personal connector is its owner's alone, or, perUser,
// no one's: every user makes a connection of it for themselves.
export interface ConnectorEntry {
  id: string;
  transport: ConnectorTransportKind;
  trust: ConnectorTrust;
  url: string | null;
  // a personal connector's owner; null for a trusted or a perUser one
  ownerUserId: string | null;
  // personal, with no owner: a connection of it per user, each their own
  perUser: boolean;
  // its sync runs confirm its links (connectors-v3.md, §7); false for one
  // with none, whose links the insurance leaves alone
  confirms: boolean;
  manifest: Manifest | null;
}

// What a connector is besides its name and manifest, as the operator (or a
// built-in one's declaration) sets it: trusted, the default, or perUser
export interface ConnectorTraits {
  perUser: boolean;
  confirms: boolean;
}

export const DEFAULT_TRAITS: ConnectorTraits = {
  perUser: false,
  confirms: true,
};

// how far a connector with these traits is trusted: a perUser one is
// personal (each user's connection a space of its own)
export const trustOf = ({ perUser }: ConnectorTraits): ConnectorTrust =>
  perUser ? 'personal' : 'trusted';

const OWNER_TYPES: Record<OwnerType, OwnerKind> = {
  user: OwnerKind.USER,
  group: OwnerKind.GROUP,
};

// who may own a connection of the kind; none named is a person
export const ownersOf = (kind: ConnectionKind): OwnerType[] =>
  kind.owners.length
    ? (Object.keys(OWNER_TYPES) as OwnerType[]).filter((t) =>
        kind.owners.includes(OWNER_TYPES[t]),
      )
    : ['user'];

// whether the user may connect with it, or see it offered: a personal
// connector is its owner's alone, a perUser one each user's for
// themselves, the rest anyone's
export const usableBy = (connector: ConnectorEntry, userId: string) =>
  connector.trust === 'trusted' ||
  connector.perUser ||
  connector.ownerUserId === userId;

// The kinds of a connector a user may connect with as themselves, or (an
// admin) for a group
export const kindsFor = (connector: ConnectorEntry, ownerType: OwnerType) =>
  (connector.manifest?.kinds ?? []).filter(
    (kind) =>
      ownersOf(kind).includes(ownerType) &&
      (connector.trust === 'trusted' || ownerType === 'user'),
  );

// The connector's kind, NoSuchKindError for one it doesn't make
export function kindOf(connector: ConnectorEntry, kindId: string) {
  const kind = connector.manifest?.kinds.find((k) => k.id === kindId);
  if (!kind) throw new NoSuchKindError(connector.id, kindId);
  return kind;
}

// The rules of who owns a connection (connectors-v3.md, §5): the kind
// names its owners, and a personal connector's connections are its
// owner's alone (any user's own, for a perUser one), never a group's nor
// another user's. Whether the one asking may connect for a group (an
// admin) is the use case's.
export function checkOwner(
  connector: ConnectorEntry,
  kind: ConnectionKind,
  owner: Owner,
) {
  if (connector.trust === 'personal') {
    // someone else's personal connector is none at all to them
    if (
      owner.type === 'user' &&
      !connector.perUser &&
      owner.id !== connector.ownerUserId
    )
      throw new NoSuchConnectorError(connector.id);
    if (owner.type !== 'user')
      throw new OwnerNotAllowedError(connector.id, kind.id);
  }
  if (!ownersOf(kind).includes(owner.type))
    throw new OwnerNotAllowedError(connector.id, kind.id);
}

// The space a connection's items are in (connectors-v3.md, §2): a trusted
// connector's one, shared by all its connections, or one of the
// connection's own
export const spaceOf = (connector: ConnectorEntry, connectionId: string) =>
  connector.trust === 'trusted' ? connector.id : `p:${connectionId}`;

// The connectors kept in the database: the built-in ones as the hub found
// them, the external ones as the operator registered them and as they last
// described or announced themselves
export abstract class ConnectorRepository {
  abstract all(): Promise<ConnectorEntry[]>;
  abstract find(id: string): Promise<ConnectorEntry | null>;
  // the built-in ones, as found in this process, replacing what was kept
  abstract saveBuiltin(connectors: readonly ConnectorEntry[]): Promise<void>;
  // ConnectorExistsError for a name taken
  abstract add(connector: ConnectorEntry): Promise<void>;
  abstract saveManifest(
    id: string,
    manifest: Manifest,
    at: Date,
  ): Promise<void>;
  // a user's personal connectors, with their keys
  abstract removeOwnedBy(userId: string): Promise<void>;
}
