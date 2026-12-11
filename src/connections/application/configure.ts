import { Injectable } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { isDeepStrictEqual } from 'node:util';
import { create, type JsonObject } from '@bufbuild/protobuf';
import {
  ConfigureDoneSchema,
  ConfigureRequestSchema,
  ConfigureResponseSchema,
  OwnerKind,
  type ConfigureResponse,
  type ConnectionKind,
} from '@app/connector-kit';
import { DomainError } from '@app/kernel';
import { configuredOf } from '../domain/configured.js';
import {
  Connection,
  ConnectionRepository,
  type Configured,
} from '../domain/connection.js';
import {
  checkOwner,
  kindOf,
  usableBy,
  type ConnectorEntry,
} from '../domain/connector.js';
import {
  AccountConnectedError,
  ConfigureRefusedError,
  ConnectorUnavailableError,
  NoSuchConnectorError,
  NoSuchGroupError,
  OnePerOwnerError,
  PerUserConnectorError,
  SeedNotSettledError,
} from '../domain/errors.js';
import { RunRequestedEvent } from '../domain/events.js';
import { answerByFields } from '../domain/fields.js';
import { groupOwner, userOwner, type Owner } from '../domain/owner.js';
import { plainText } from '../domain/plain-text.js';
import { SecretsVault } from '../domain/secrets-vault.js';
import { Connections } from './connections.js';
import { Connectors } from './connectors.js';
import { AdminsPort, ConnectorTransport, GroupsPort } from './ports.js';
import { formView, type FormView } from './views.js';

// A step of Configure as the person answers it: the step's name (none for
// the first), and the answers to its fields and the earlier steps'
export interface ConfigureInput {
  step?: string;
  answers: JsonObject;
}

// the next step's form, or the connection it settled
export type ConfigureOutcome =
  | { form: FormView; connection?: undefined }
  | { connection: Connection; form?: undefined };

const OWNER_KINDS = { user: OwnerKind.USER, group: OwnerKind.GROUP };

// what a seed did to a connection: made it, changed it, or found it as it is
export type SeedOutcome = 'created' | 'updated' | 'unchanged';

// the one Configure settled as the seed has it, and what became of it
export interface Seeded {
  connection: Connection;
  outcome: SeedOutcome;
}

// Configure (connectors-v3.md, §8): the hub hands the person's answers to
// the connector, step by step, till it settles a connection, or refuses
// what was answered in words of its own. The hub reads nothing of the
// answers: what a source takes is the connector's to say. Then it keeps
// the connection: its secrets sealed with its settings, one per owner and
// account of the source.
@Injectable()
export class Configure {
  constructor(
    private readonly connectors: Connectors,
    private readonly transport: ConnectorTransport,
    private readonly connections: ConnectionRepository,
    private readonly owned: Connections,
    private readonly vault: SecretsVault,
    private readonly groups: GroupsPort,
    private readonly admins: AdminsPort,
    private readonly events: EventBus,
  ) {}

  // A connection of the user's own, as they make it. A perUser
  // connector's is the hub's to make (PerUserConnectorError)
  async asUser(
    userId: string,
    connectorId: string,
    kind: string,
    input: ConfigureInput,
  ) {
    const connector = await this.connectors.usable(connectorId, userId);
    if (connector.perUser) throw new PerUserConnectorError(connectorId);
    return this.configure(connector, kind, userOwner(userId), input, null);
  }

  // The user's one connection of a perUser connector, as the hub makes it
  // on first use (OwnConnections): no answers, nobody to answer a step.
  // NoSuchConnectorError for a connector that isn't perUser
  async perUser(userId: string, connector: ConnectorEntry, kind: string) {
    if (!connector.perUser || !usableBy(connector, userId))
      throw new NoSuchConnectorError(connector.id);
    return this.configure(
      connector,
      kind,
      userOwner(userId),
      { answers: {} },
      null,
    );
  }

  // a group's connection, which only an admin makes
  async forGroup(
    actorId: string,
    groupId: string,
    connectorId: string,
    kind: string,
    input: ConfigureInput,
  ) {
    if (
      !(await this.admins.isAdmin(actorId)) ||
      !(await this.groups.exists(groupId))
    )
      throw new NoSuchGroupError(groupId);
    const connector = await this.connectors.get(connectorId);
    return this.configure(connector, kind, groupOwner(groupId), input, null);
  }

  // A connection configured again, by its owner or (a group's) an admin;
  // a perUser connector's never is (PerUserConnectorError)
  async again(actorId: string, connectionId: string, input: ConfigureInput) {
    const connection = await this.owned.changeableBy(actorId, connectionId);
    const { connectorId, kind } = connection.snapshot;
    const connector = await this.connectors.get(connectorId);
    if (connector.perUser) throw new PerUserConnectorError(connectorId);
    return this.configure(connector, kind, connection.owner, input, connection);
  }

  // A group's connection the operator declares (connections:seed): the
  // answers of one step, as an admin would give them. It's the connection
  // there is when the connector settles the same account of the source
  // (Configure's own rule) or, failing that, one of the kind with the same
  // label; `label` names it in place of the connector's. Left as it is when
  // what's settled is what it has, so a second seed changes nothing. The
  // group is the seed's to have found: it names no actor, as it runs in the
  // hub's process. A connector that asks for another step, or settles
  // secrets, is refused: secrets are never declared.
  async seed(
    groupId: string,
    connectorId: string,
    kindId: string,
    answers: JsonObject,
    label?: string,
  ): Promise<Seeded> {
    const { connector, kind, owner, configured, existing } =
      await this.settleSeed(groupId, connectorId, kindId, answers, label);
    if (existing && sameAs(existing, kind.id, configured))
      return { connection: existing, outcome: 'unchanged' };
    const connection = await this.settle(
      connector,
      kind,
      owner,
      configured,
      existing,
    );
    return {
      connection,
      outcome: existing?.id === connection.id ? 'updated' : 'created',
    };
  }

  // The group's connection a seed entry names, as seed() finds it, saving
  // nothing: null for none. For the seed's entries marked removed, so a
  // connector that no longer settles them (the source gone, a step more)
  // leaves it found by its kind and `fallbackLabel` alone
  async seeded(
    groupId: string,
    connectorId: string,
    kindId: string,
    answers: JsonObject,
    label?: string,
    fallbackLabel?: string,
  ) {
    try {
      return (
        await this.settleSeed(groupId, connectorId, kindId, answers, label)
      ).existing;
    } catch (error) {
      const byLabel = label?.trim() || fallbackLabel?.trim();
      if (
        !byLabel ||
        !(
          error instanceof ConfigureRefusedError ||
          error instanceof SeedNotSettledError ||
          error instanceof ConnectorUnavailableError
        )
      )
        throw error;
      const ofKind = await this.connections.ofKind(
        connectorId,
        kindId,
        groupOwner(groupId),
      );
      return ofKind.find((c) => c.snapshot.label === byLabel) ?? null;
    }
  }

  // the connector asked to settle a seed entry, and the connection there is
  // for it: of the same account of the source, else of the kind and label
  private async settleSeed(
    groupId: string,
    connectorId: string,
    kindId: string,
    answers: JsonObject,
    label?: string,
  ) {
    const connector = await this.connectors.get(connectorId);
    const owner = groupOwner(groupId);
    const kind = kindOf(connector, kindId);
    checkOwner(connector, kind, owner);
    const response = await this.ask(connector, kind, owner, '', answers);
    if (response.userError !== undefined)
      throw new ConfigureRefusedError(
        plainText(response.userError, connector.trust),
      );
    if (response.next.case === 'form')
      throw new SeedNotSettledError(connectorId, 'it asks for another step');
    if (response.next.case !== 'done')
      throw new ConnectorUnavailableError(connector.id, 'no answer');
    const settled = configuredOf(connector.id, response.next.value);
    if (Object.keys(settled.secrets).length)
      throw new SeedNotSettledError(connectorId, 'it settles secrets');
    const configured = { ...settled, label: label?.trim() || settled.label };
    const existing =
      (configured.identity !== null &&
        (await this.connections.byIdentity(
          connector.id,
          owner,
          configured.identity,
        ))) ||
      (await this.connections.ofKind(connector.id, kind.id, owner)).find(
        (c) => c.snapshot.label === configured.label,
      ) ||
      null;
    return { connector, kind, owner, configured, existing };
  }

  private async configure(
    connector: ConnectorEntry,
    kindId: string,
    owner: Owner,
    { step = '', answers }: ConfigureInput,
    existing: Connection | null,
  ): Promise<ConfigureOutcome> {
    const kind = kindOf(connector, kindId);
    checkOwner(connector, kind, owner);
    const response = await this.ask(connector, kind, owner, step, answers);
    if (response.userError !== undefined)
      throw new ConfigureRefusedError(
        plainText(response.userError, connector.trust),
      );
    switch (response.next.case) {
      case 'form':
        return { form: formView(response.next.value) };
      case 'done':
        return {
          connection: await this.settle(
            connector,
            kind,
            owner,
            configuredOf(connector.id, response.next.value),
            existing,
          ),
        };
      default:
        throw new ConnectorUnavailableError(connector.id, 'no answer');
    }
  }

  private async ask(
    connector: ConnectorEntry,
    kind: ConnectionKind,
    owner: Owner,
    step: string,
    answers: JsonObject,
  ): Promise<ConfigureResponse> {
    // one that only pulls has no address to be asked at: its manifest's
    // fields are what it takes
    if (connector.transport !== 'builtin' && connector.url === null)
      return byFields(kind, answers);
    try {
      return await this.transport.configure(
        connector,
        create(ConfigureRequestSchema, {
          kind: kind.id,
          step,
          answersJson: JSON.stringify(answers),
          ownerKind: OWNER_KINDS[owner.type],
        }),
      );
    } catch (error) {
      if (error instanceof DomainError) throw error;
      // its name alone: the answers, secrets among them, were in the call
      throw new ConnectorUnavailableError(
        connector.id,
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }

  // The connection Configure settled, kept. The same account of the source
  // twice for one owner is one connection; configured again with another
  // account, it's a new connection that takes the old one's place, as what
  // was read through it is the old account's
  private async settle(
    connector: ConnectorEntry,
    kind: ConnectionKind,
    owner: Owner,
    configured: Configured,
    existing: Connection | null,
  ) {
    let connection: Connection | null = null;
    if (existing && !existing.isOtherAccount(configured)) connection = existing;
    else if (configured.identity !== null)
      connection = await this.connections.byIdentity(
        connector.id,
        owner,
        configured.identity,
      );
    if (connection && connection.snapshot.kind !== kind.id)
      throw new AccountConnectedError(connection.id);
    if (connection) connection.reconfigure(configured);
    else {
      // a perUser connector is one connection per user, whatever its kind:
      // the user's own space of it (an upload's, say) is that one
      const others = connector.perUser
        ? (await this.connections.ofOwner(owner)).filter(
            (c) => c.snapshot.connectorId === connector.id,
          )
        : await this.connections.ofKind(connector.id, kind.id, owner);
      if (
        (connector.perUser || !kind.multiple) &&
        others.some((c) => c.id !== existing?.id)
      )
        throw new OnePerOwnerError(
          connector.id,
          connector.perUser ? null : kind.id,
        );
      connection = Connection.create(
        connector,
        kind.id,
        owner,
        configured,
        new Date(),
      );
    }
    const sealed = Object.keys(configured.secrets).length
      ? this.vault.seal(
          { secrets: configured.secrets, settings: configured.settings },
          { connectionId: connection.id, owner, connectorId: connector.id },
        )
      : null;
    await this.connections.save(connection, sealed);
    if (existing && existing.id !== connection.id)
      await this.owned.removeConnection(existing);
    this.events.publish(new RunRequestedEvent(connection.id, 'configure'));
    return connection;
  }
}

// Configure's answer for a connector that only pulls (answerByFields)
function byFields(kind: ConnectionKind, answers: JsonObject) {
  const answer = answerByFields(kind, answers);
  if (answer.error !== undefined)
    return create(ConfigureResponseSchema, { userError: answer.error });
  return create(ConfigureResponseSchema, {
    next: {
      case: 'done',
      value: create(ConfigureDoneSchema, {
        settingsJson: JSON.stringify(answer.settings),
        secretsJson: JSON.stringify(answer.secrets),
        label: answer.label,
      }),
    },
  });
}

// what the seed would settle is what the connection has, and it reads
const sameAs = (
  connection: Connection,
  kind: string,
  configured: Configured,
) => {
  const s = connection.snapshot;
  return (
    s.kind === kind &&
    s.status === 'active' &&
    s.label === configured.label &&
    s.identity === configured.identity &&
    s.expiresAt?.getTime() === configured.expiresAt?.getTime() &&
    isDeepStrictEqual(s.settings, configured.settings)
  );
};
