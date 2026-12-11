import {
  ConflictError,
  InvalidError,
  NotFoundError,
  UnavailableError,
  UnprocessableError,
} from '@app/kernel';

// No connector of that name, or one the user may not use (someone else's
// personal connector): one answer for both
export class NoSuchConnectorError extends NotFoundError {
  readonly reason = 'NO_SUCH_CONNECTOR';

  constructor(readonly connectorId: string) {
    super(`no connector "${connectorId}"`);
  }
}

// The connector makes no connection of that kind
export class NoSuchKindError extends NotFoundError {
  readonly reason = 'NO_SUCH_KIND';

  constructor(
    readonly connectorId: string,
    readonly kindId: string,
  ) {
    super(`connector "${connectorId}" makes no connection of kind "${kindId}"`);
  }
}

// No connection of that id, or none the user may touch: one answer for both
export class NoSuchConnectionError extends NotFoundError {
  readonly reason = 'NO_SUCH_CONNECTION';

  constructor(readonly connectionId: string) {
    super('no such connection');
  }
}

// No group of that id, or the one asking is no admin, the only ones who
// connect for a group: one answer for both
export class NoSuchGroupError extends NotFoundError {
  readonly reason = 'NO_SUCH_GROUP';

  constructor(readonly groupId: string) {
    super('no such group');
  }
}

// The kind is not for this owner: its manifest names other owners, or the
// connector is someone's personal one, which only its owner connects with
export class OwnerNotAllowedError extends InvalidError {
  readonly reason = 'OWNER_NOT_ALLOWED';

  constructor(
    readonly connectorId: string,
    readonly kindId: string,
  ) {
    super(`a connection of kind "${kindId}" can't have this owner`);
  }
}

// The kind makes one connection per owner (multiple: false), or the
// connector one per user of any kind (perUser, kindId null), and the owner
// has it: configure that one again instead
export class OnePerOwnerError extends ConflictError {
  readonly reason = 'ONE_PER_OWNER';

  constructor(
    readonly connectorId: string,
    readonly kindId: string | null,
  ) {
    super(
      kindId === null
        ? `one connection of connector "${connectorId}" per user, and there is one`
        : `one connection of kind "${kindId}" per owner, and there is one`,
    );
  }
}

// The connector refused what was answered (Configure's user_error): its
// words, as plain text, for the person to read
export class ConfigureRefusedError extends UnprocessableError {
  readonly reason = 'CONFIGURE_REFUSED';
}

// The connector couldn't be asked, or answered what isn't an answer.
// Names nothing of the call: answers with secrets were in it
export class ConnectorUnavailableError extends UnavailableError {
  readonly reason = 'CONNECTOR_UNAVAILABLE';

  constructor(
    readonly connectorId: string,
    readonly failure: string,
  ) {
    super(`connector "${connectorId}" could not be asked`);
  }
}

// What the connector settled isn't something the hub keeps: settings or
// secrets not a JSON object, too large, no label
export class InvalidConfigurationError extends UnavailableError {
  readonly reason = 'INVALID_CONFIGURATION';

  constructor(
    readonly connectorId: string,
    readonly issue: string,
  ) {
    super(`connector "${connectorId}" settled an invalid connection: ${issue}`);
  }
}

// Sealed secrets that don't open: sealed under a key no longer listed, for
// another connection, or with settings changed since. Names none of it.
export class UnreadableSecretsError extends InvalidError {
  readonly reason = 'UNREADABLE_SECRETS';

  constructor() {
    super("a connection's sealed secrets do not open");
  }
}

// Secrets to seal and no key to seal them under (CONNECTION_SECRETS)
export class NoVaultKeyError extends UnavailableError {
  readonly reason = 'NO_VAULT_KEY';

  constructor() {
    super('CONNECTION_SECRETS names no key to seal secrets under');
  }
}

// A connector of that name is there already
export class ConnectorExistsError extends ConflictError {
  readonly reason = 'CONNECTOR_EXISTS';

  constructor(readonly connectorId: string) {
    super(`there is a connector "${connectorId}" already`);
  }
}

// No key of that id for the connector
export class NoSuchKeyError extends NotFoundError {
  readonly reason = 'NO_SUCH_KEY';

  constructor(readonly keyId: string) {
    super('no such key');
  }
}

// What a connector said it is isn't a manifest: `issues` say why
export class InvalidManifestError extends InvalidError {
  readonly reason = 'INVALID_MANIFEST';

  constructor(readonly issues: readonly string[]) {
    super(`invalid manifest: ${issues.join('; ')}`);
  }
}

// The account of the source the connector settled is the owner's already,
// through a connection of another kind: one account, one connection
export class AccountConnectedError extends ConflictError {
  readonly reason = 'ACCOUNT_CONNECTED';

  constructor(readonly connectionId: string) {
    super('this account of the source is connected already, as another kind');
  }
}

// A connection the seed (connections:seed) can't declare: its connector
// asks for more than one step, or settles secrets, which are never declared
export class SeedNotSettledError extends UnprocessableError {
  readonly reason = 'SEED_NOT_SETTLED';

  constructor(
    readonly connectorId: string,
    readonly issue: string,
  ) {
    super(`connector "${connectorId}" can't be seeded: ${issue}`);
  }
}

// The same account of the source was connected for the owner meanwhile,
// by a call at the same time: the database keeps one connection per
// connector, owner and identity
export class ConnectionExistsError extends ConflictError {
  readonly reason = 'CONNECTION_EXISTS';

  constructor(readonly connectorId: string) {
    super('this account of the source was connected meanwhile');
  }
}

// A perUser connector's connection is the hub's to make, on first use, and
// a part of it writes to it for the user (uploads): it's not connected,
// configured again or read now by hand
export class PerUserConnectorError extends UnprocessableError {
  readonly reason = 'PER_USER_CONNECTOR';

  constructor(readonly connectorId: string) {
    super(
      `connector "${connectorId}" makes its connection itself, on first use; it isn't configured or read by hand`,
    );
  }
}
