import type { JsonObject } from '@bufbuild/protobuf';
import {
  FieldType,
  type ConnectionKind,
  type Field,
  type Form,
} from '@app/connector-kit';
import type { Connection, ConnectionStatus } from '../domain/connection.js';
import type { Owner } from '../domain/owner.js';
import type { Accessible } from './connections.js';

// What the use cases hand the edges: plain values, never a secret.

export type FieldTypeName = 'text' | 'url' | 'number' | 'boolean' | 'select';

const FIELD_TYPES: Record<FieldType, FieldTypeName> = {
  [FieldType.UNSPECIFIED]: 'text',
  [FieldType.TEXT]: 'text',
  [FieldType.URL]: 'url',
  [FieldType.NUMBER]: 'number',
  [FieldType.BOOLEAN]: 'boolean',
  [FieldType.SELECT]: 'select',
};

export interface FieldView {
  key: string;
  label: string;
  description: string | null;
  type: FieldTypeName;
  // asked for, never shown again
  secret: boolean;
  required: boolean;
  options: { value: string; label: string }[];
}

export interface FormView {
  step: string;
  title: string;
  text: string | null;
  fields: FieldView[];
}

export interface KindView {
  id: string;
  title: string;
  description: string | null;
  // the first step's fields
  fields: FieldView[];
  multiple: boolean;
  stepped: boolean;
}

export interface ConnectionView {
  id: string;
  connector: string;
  kind: string;
  label: string;
  owner: Owner;
  settings: JsonObject;
  status: ConnectionStatus;
  expiresAt: Date | null;
  createdAt: Date;
  // a perUser connector's, the hub's to make and write to (the user's
  // uploads): not configured again or read now by hand
  perUser: boolean;
}

// A group's connection as a member of the group sees it: what it is and
// whether they subscribed, never its settings or owner, which are the
// admins' who configured it
export interface GroupConnectionView {
  id: string;
  connector: string;
  kind: string;
  label: string;
  status: ConnectionStatus;
  subscribed: boolean;
}

export const fieldView = (field: Field): FieldView => ({
  key: field.key,
  label: field.label,
  description: field.description ?? null,
  type: FIELD_TYPES[field.type] ?? 'text',
  secret: field.secret,
  required: field.required,
  options: field.options.map(({ value, label }) => ({ value, label })),
});

export const formView = (form: Form): FormView => ({
  step: form.step,
  title: form.title,
  text: form.text ?? null,
  fields: form.fields.map(fieldView),
});

export const kindView = (kind: ConnectionKind): KindView => ({
  id: kind.id,
  title: kind.title,
  description: kind.description ?? null,
  fields: kind.fields.map(fieldView),
  multiple: kind.multiple,
  stepped: kind.stepped,
});

// the connection, perUser if its connector is
export function connectionView(
  connection: Connection,
  perUser: boolean,
): ConnectionView {
  const s = connection.snapshot;
  return {
    id: s.id,
    connector: s.connectorId,
    kind: s.kind,
    label: s.label,
    owner: s.owner,
    settings: s.settings,
    status: s.status,
    expiresAt: s.expiresAt,
    createdAt: s.createdAt,
    perUser,
  };
}

// the user's groups' connections among those they read through, as a
// member sees them
export const groupConnectionsView = (
  accessible: readonly Accessible[],
): GroupConnectionView[] =>
  accessible
    .filter(({ connection }) => connection.owner.type === 'group')
    .map(({ connection, subscribed }) => {
      const s = connection.snapshot;
      return {
        id: s.id,
        connector: s.connectorId,
        kind: s.kind,
        label: s.label,
        status: s.status,
        subscribed,
      };
    });
