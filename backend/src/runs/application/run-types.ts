import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { RunFailCode, RunStatus, RunTrigger } from '../domain/run.js';

// The shapes runs passes between its use cases and its adapters.

// A run's job in its connector's queue: which run, of which connection
export interface RunJob {
  runId: string;
  connectionId: string;
}

// a connection as a run gets it, its secrets open
export interface RunConnection {
  id: string;
  connectorId: string;
  kind: string;
  space: string;
  trusted: boolean;
  status: 'active' | 'rejected' | 'disabled';
  settings: JsonObject;
  secrets: JsonObject;
  state: JsonValue | null;
}

export interface ConnectionSummary {
  id: string;
  kind: string;
  settings: JsonObject;
  status: 'active' | 'rejected' | 'disabled';
}

// a run as its history shows it, its progress as the hub counted it
export interface RunView {
  id: string;
  connectionId: string;
  trigger: RunTrigger;
  status: RunStatus;
  attempt: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  upserts: number;
  blobs: number;
  bytes: number;
  expected: number | null;
  failCode: RunFailCode | null;
  failScope: string | null;
  failMessage: string | null;
  retryAfter: Date | null;
}
