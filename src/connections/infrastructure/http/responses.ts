import { ApiProperty } from '@nestjs/swagger';
import type { JsonObject } from '@bufbuild/protobuf';
import type { ConnectionStatus } from '../../domain/connection.js';
import type { OwnerType } from '../../domain/owner.js';
import type { ConfigureOutcome } from '../../application/configure.js';
import type { OfferedConnector } from '../../application/connectors.js';
import {
  connectionView,
  kindView,
  type ConnectionView,
  type FieldTypeName,
  type FieldView,
  type FormView,
  type GroupConnectionView,
  type KindView,
} from '../../application/views.js';

// What the routes answer with, described for OpenAPI: never a secret.

export class OptionResponse {
  @ApiProperty() value!: string;
  @ApiProperty() label!: string;
}

export class FieldResponse implements FieldView {
  @ApiProperty({ description: 'the key its answer goes by' }) key!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ enum: ['text', 'url', 'number', 'boolean', 'select'] })
  type!: FieldTypeName;
  @ApiProperty({
    description: 'asked for and never shown again: a password field',
  })
  secret!: boolean;
  @ApiProperty() required!: boolean;
  @ApiProperty({ type: [OptionResponse], description: "a select's options" })
  options!: OptionResponse[];
}

export class FormResponse implements FormView {
  @ApiProperty({ description: 'the step to name when answering it' })
  step!: string;
  @ApiProperty() title!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'what to say above the fields, plain text',
  })
  text!: string | null;
  @ApiProperty({ type: [FieldResponse] }) fields!: FieldResponse[];
}

export class KindResponse implements KindView {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: [FieldResponse], description: "the first step's" })
  fields!: FieldResponse[];
  @ApiProperty({ description: 'many connections of it per owner, or one' })
  multiple!: boolean;
  @ApiProperty({ description: 'more steps follow the first' })
  stepped!: boolean;
}

export class ConnectorResponse {
  @ApiProperty({ example: 'canvas' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({
    description: "someone else's code, yours: its items are its own",
  })
  personal!: boolean;
  @ApiProperty({ type: [KindResponse] }) kinds!: KindResponse[];
}

export class OwnerResponse {
  @ApiProperty({ enum: ['user', 'group'] }) type!: OwnerType;
  @ApiProperty() id!: string;
}

export class ConnectionResponse implements ConnectionView {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'canvas' }) connector!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: OwnerResponse }) owner!: OwnerResponse;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'what the connector settled, none of it secret',
  })
  settings!: JsonObject;
  @ApiProperty({
    enum: ['active', 'rejected', 'disabled'],
    description:
      'rejected: the source refused its credential, configure it again',
  })
  status!: ConnectionStatus;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'when the source said its credential stops working',
  })
  expiresAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({
    description:
      "a perUser connector's (your uploads): the hub makes it on first use and writes to it, so it isn't configured again or read now",
  })
  perUser!: boolean;
}

// a group's connection as its members see it: no settings, no owner
export class GroupConnectionResponse implements GroupConnectionView {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'canvas' }) connector!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ enum: ['active', 'rejected', 'disabled'] })
  status!: ConnectionStatus;
  @ApiProperty({ description: 'a search covers it by default' })
  subscribed!: boolean;
}

export class ConfigureResponse {
  @ApiProperty({
    type: FormResponse,
    nullable: true,
    description: 'the next step to answer; null once settled',
  })
  form!: FormResponse | null;
  @ApiProperty({
    type: ConnectionResponse,
    nullable: true,
    description: 'the connection settled; null while steps remain',
  })
  connection!: ConnectionResponse | null;
}

export class ConnectorKeyResponse {
  @ApiProperty() id!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) revokedAt!: Date | null;
}

export class IssuedKeyResponse {
  @ApiProperty() id!: string;
  @ApiProperty({
    description: 'the key, shown this once: the hub keeps only its hash',
  })
  key!: string;
}

export class AdminConnectorResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['builtin', 'grpc', 'http'] }) transport!: string;
  @ApiProperty({ enum: ['trusted', 'personal'] }) trust!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
  @ApiProperty({
    description: 'it described or announced itself: it makes connections',
  })
  described!: boolean;
  @ApiProperty({
    type: [KindResponse],
    description: 'the kinds an admin connects for a group',
  })
  groupKinds!: KindResponse[];
}

// how the routes shape what the use cases give

export const connectorResponse = ({
  connector,
  kinds,
}: OfferedConnector): ConnectorResponse => ({
  id: connector.id,
  title: connector.manifest?.title ?? connector.id,
  description: connector.manifest?.description ?? null,
  personal: connector.trust === 'personal',
  kinds: kinds.map(kindView),
});

export const configureResponse = (
  outcome: ConfigureOutcome,
): ConfigureResponse => ({
  form: outcome.form ?? null,
  // Configure settles none of a perUser connector's by hand
  connection: outcome.connection
    ? connectionView(outcome.connection, false)
    : null,
});
