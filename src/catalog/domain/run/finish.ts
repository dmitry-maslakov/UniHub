import type { Json } from '@app/kernel';
import { StateTooLargeError } from './errors.js';

// What a run says when it fails a scope (connectors-v3.md, §6, §7), by the
// contract's words; scope is a key, '' for the whole connection
export type FailCode =
  'auth' | 'not_found' | 'forbidden' | 'rate_limited' | 'down';

export interface FailInput {
  scope: string;
  code: FailCode;
  retryAfter?: Date;
  message?: string;
}

// a personal connector's text is shown as plain text, and kept short
export const MAX_MESSAGE = 1000;

// What a run says when it's done: its new state, how many items it
// expected, whether it saw only part of the source, and the source's facts
export interface FinishInput {
  state: Json;
  expected?: number;
  partial?: boolean;
  tokenExpiresAt?: Date;
  // the cheap signal that nothing changed since the state: what the last
  // complete listing confirmed still holds
  unchanged?: boolean;
}

export const MAX_STATE_BYTES = 64 * 1024;

// JSON as postgres writes jsonb out (a space after each ':' and ','), which
// its check of the state's size measures
export function jsonbText(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${jsonbText(v)}`)
      .join(', ')}}`;
  return JSON.stringify(value);
}

// the state as it's kept, or StateTooLargeError
export function checkState(state: Json) {
  if (Buffer.byteLength(jsonbText(state)) > MAX_STATE_BYTES)
    throw new StateTooLargeError(MAX_STATE_BYTES);
  return state;
}

// What a run leaves for its Finish: a Complete, and the registering of a
// set it used that the hub didn't know. Both apply only to a run that
// didn't say it was partial (§4, §7)
export type Deferred =
  | { kind: 'complete'; scope: string }
  | { kind: 'set'; scope: string; key: string };
