import type { Readable } from 'node:stream';
import type { Entry, Node } from '../domain/tree.js';

// What uploads needs of the rest of the hub, as ports: the rules stay in
// the use cases and the domain, the other modules' services with their
// adapters.

// a user's uploads connection: its id and its space
export interface OwnSpace {
  id: string;
  space: string;
}

// Connections' one connection per user of the uploads connector
export abstract class UploadSpaces {
  // null for none yet
  abstract of(userId: string): Promise<OwnSpace | null>;
  // made on first use, one however many ask at once
  abstract ensure(userId: string): Promise<OwnSpace>;
}

// the bytes and links of the quota, used and at most
export interface Usage {
  bytes: number;
  items: number;
  maxBytes: number;
  maxItems: number;
}

// The connection's items as the catalog has them
export abstract class UploadTree {
  abstract item(
    connectionId: string,
    by: { itemId: string } | { key: string },
  ): Promise<Node | null>;
  // the item and all under it, a parent before its children
  abstract subtree(connectionId: string, itemId: string): Promise<Node[]>;
  // none for a user with no connection yet
  abstract usage(space: OwnSpace | null): Promise<Usage>;
}

// what a run writes, as its RunCtx writes it
export interface Writes {
  upsert(entries: readonly Entry[]): Promise<void>;
  // these and all under them
  remove(keys: readonly string[]): Promise<void>;
  putBlob(contentId: string, bytes: Readable, sha256: string): Promise<void>;
}

// Each of the user's writes is a run of its own (runs' UserRuns), through
// the catalog's RunWriter
export abstract class UploadRuns {
  abstract run<T>(
    connectionId: string,
    write: (writes: Writes) => Promise<T>,
  ): Promise<T>;
}

// The user's own top folder in a course they read (access's placement of
// a course of theirs), and out of it
export abstract class UploadCourses {
  abstract show(
    userId: string,
    itemId: string,
    course: string,
    year: number | null,
  ): Promise<void>;
  abstract stop(userId: string, itemId: string): Promise<void>;
}
