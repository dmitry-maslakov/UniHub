import type { FailKind, manifestSchema } from '@app/connector-kit';

// a content's bytes: whole, or as they come
export type BlobData = Uint8Array | AsyncIterable<Uint8Array>;
import type { Json } from '@app/kernel';
import type { z } from 'zod';
import type { RunContext } from './run.js';

// A connector (connectors-v3.md, section 6) knows one source and tells the
// hub what is in it. The hub knows nothing of the source: every rule that
// would be meaningless without this connector lives here, in its code.

// A manifest in its JSON form, as connector-kit checks it
export type ManifestJson = z.input<typeof manifestSchema>;
export type FieldJson = NonNullable<
  ManifestJson['kinds'][number]['fields']
>[number];

export type OwnerKind = 'user' | 'group';

// One step of a connection's form, as the hub asks it
export interface ConfigureInput {
  kind: string;
  // empty for the first
  step: string;
  // the answers to the fields, the earlier steps' too
  answers: Record<string, unknown>;
  owner: OwnerKind;
}

export interface ConfigureForm {
  step: string;
  title: string;
  text?: string;
  fields: FieldJson[];
}

export interface ConfigureDone {
  settings: Record<string, Json>;
  // kept apart from settings, never shown again
  secrets: Record<string, string>;
  // what the connection is called to its owner
  label: string;
  // who the source says the owner is: one connection per identity
  identity?: string;
  // when the source says the token stops working
  expiresAt?: Date;
}

// The next step, the settings, or a refusal the person reads as plain text
// (with the form again, or alone)
export type ConfigureAnswer =
  | { form: ConfigureForm; error?: string }
  | { done: ConfigureDone }
  | { error: string };

// What a class marked @Connector implements. describe() comes from the
// decorator.
export interface ConnectsSource {
  // Stop when `signal` aborts. Secrets typed in go nowhere but the source
  // and `done.secrets`: never in an error, a log or `settings`.
  configure(
    input: ConfigureInput,
    signal: AbortSignal,
  ): Promise<ConfigureAnswer>;
  // One run of one connection: list what the source shows it, through
  // `run` (see run.ts), until done or `run.signal` aborts.
  sync(run: RunContext): Promise<void>;
}

// A thing in a connection's view. `key` is unique across all of the
// connector's sources: it carries the source's address
// (`canvas.example.edu/file:123`). Whatever depends on who looks (titles,
// dates of a section) is metadata here; content that depends on who looks
// takes a key of its own (`quiz:5:student`).
export interface RunItem {
  key: string;
  // the key of the parent, sent earlier in this run or in an earlier one. An
  // attachment is sent only with what it is attached to
  parent?: string;
  type: string;
  title?: string;
  url?: string;
  mime?: string;
  size?: number;
  publishedAt?: Date;
  updatedAt?: Date;
  meta?: Json;
  // for things with no file: a calendar event, a message
  attrs?: Json;
  text?: string;
  // Names the bytes: required for a thing that has them, absent for one the
  // source shows but does not give. Name only what the source confirmed in
  // this run with this access (the ownership rule, section 4)
  contentId?: string;
}

export type ContentState = 'have' | 'missing' | 'downloading';

export interface FinishInput {
  state: Json | null;
  // the hash of the state the run began with (stableHash): the hub refuses
  // the finish of a run whose connection's state moved on since (RUN_LOST)
  expected?: string;
  // the run did not see it all: none of its Complete counts, no set is made
  partial: boolean;
  facts?: { tokenExpiresAt?: Date; unchanged?: boolean };
}

export interface FailInput {
  scope: string;
  kind: FailKind;
  // seconds
  retryAfter?: number;
  message?: string;
}

// The hub's calls of one run (section 8): the in-process one of a built-in
// connector, or FakeHub. A refusal is a HubRefusedError.
export interface RunPort {
  upsert(items: RunItem[]): Promise<void>;
  remove(keys: string[]): Promise<void>;
  // '' is the whole connection
  complete(scope: string): Promise<void>;
  have(contentIds: string[]): Promise<Map<string, ContentState>>;
  // answers the sha256 of the bytes
  putBlob(contentId: string, data: BlobData): Promise<string>;
  haveSet(setId: string): Promise<boolean>;
  useSet(scope: string, setId: string): Promise<void>;
  fail(input: FailInput): Promise<void>;
  finish(input: FinishInput): Promise<void>;
}

// A connection as a run sees it
export interface RunConnection {
  id: string;
  kind: string;
  settings: Record<string, Json>;
  secrets: Record<string, string>;
  // what the connection's last finished run saved, null at first
  state: Json | null;
}
