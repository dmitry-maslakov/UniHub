import type { ContentHash } from '@app/kernel';

// What the hub tells plugins when something actually changed (not on every
// resend), by sha256: bytes or a text are processed and indexed once,
// whoever's links name them (connectors-v3.md, §4). Topic names and
// payloads are part of the contract.

// Bytes the hub has now under a content id, the first time they are named
export interface ContentReferenced {
  hash: ContentHash;
}

// Bytes no link names any longer (with their archives' members counted):
// what was made of them goes
export interface ContentUnreferenced {
  hash: ContentHash;
}

// An item's text the hub keeps now, the first time a link names it
export interface TextReferenced {
  hash: ContentHash;
}

export interface Messages {
  'content.referenced': ContentReferenced;
  'content.unreferenced': ContentUnreferenced;
  'text.referenced': TextReferenced;
}

export type Topic = keyof Messages;

// a message of one of these topics, any by default; switch on `topic` and
// the payload type follows
export type Message<T extends Topic = Topic> = {
  [K in T]: { topic: K; payload: Messages[K] };
}[T];

export const CONTENT_REFERENCED = 'content.referenced' satisfies Topic;
export const CONTENT_UNREFERENCED = 'content.unreferenced' satisfies Topic;
export const TEXT_REFERENCED = 'text.referenced' satisfies Topic;
