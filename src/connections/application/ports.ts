import type {
  ConfigureRequest,
  ConfigureResponse,
  Manifest,
  RunGrant,
} from '@app/connector-kit';
import type { ConnectorEntry, ConnectorTraits } from '../domain/connector.js';

// a built-in connector as it describes itself, and what it declares it is
export interface FoundBuiltin {
  manifest: Manifest;
  traits: ConnectorTraits;
}

// The connectors built into the hub, as they describe themselves
export abstract class BuiltinConnectors {
  abstract found(): Promise<FoundBuiltin[]>;
}

// How the hub calls a connector, whichever way it's reached (built in, an
// operator's service, someone's over HTTP): the rules are the same.
// ConnectorUnavailableError when it can't be asked.
export abstract class ConnectorTransport {
  abstract configure(
    connector: ConnectorEntry,
    request: ConfigureRequest,
  ): Promise<ConfigureResponse>;
  // what the connector says it is
  abstract describe(connector: ConnectorEntry): Promise<Manifest>;
  // Starts a run the hub assigned at a push connector (Sync): resolves once
  // the connector took it; the run then calls the hub with the grant's
  // token. A built-in connector's runs go in the hub's process, so none is
  // called this way
  abstract sync(connector: ConnectorEntry, grant: RunGrant): Promise<void>;
}

// Identity's groups (connectors-v3.md, §2), as connections need them: which
// a user is in now, the implicit one everyone is in included, and whether
// one is there at all
export abstract class GroupsPort {
  abstract groupsOf(userId: string): Promise<string[]>;
  abstract exists(groupId: string): Promise<boolean>;
}

// whether the user may do what only admins may, now
export abstract class AdminsPort {
  abstract isAdmin(userId: string): Promise<boolean>;
}

// a group as the seed declares it, by the slug the hub knows it by
export interface DeclaredGroup {
  slug: string;
  name: string;
  emailDomains: readonly string[];
}

// Identity's groups as the seed (connections:seed) sets them, through its
// own commands: the ones there are, a new one, one changed
export abstract class GroupDirectory {
  abstract list(): Promise<(DeclaredGroup & { id: string })[]>;
  // the new group's id
  abstract create(group: DeclaredGroup): Promise<string>;
  abstract update(
    id: string,
    group: Omit<DeclaredGroup, 'slug'>,
  ): Promise<void>;
}
