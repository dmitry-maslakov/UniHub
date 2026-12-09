import type { Json } from '@app/kernel';
import type { FailInput } from '../domain/run/finish.js';

// What a run's writes change outside catalog's tables: its connection
// (connections') and its row of history (runs'). Ports, so the rules stay
// here and the tables with their modules.

export abstract class ConnectionFacts {
  // the source refused the credential, or it ran out: the connection is
  // rejected, and what it reaches unread till it's set up again (§7)
  abstract reject(connectionId: string): Promise<void>;
  // who reads what through the connection may have changed: its epoch goes
  // up, for caches of access
  abstract touch(connectionId: string): Promise<void>;
  // a run finished: its new state, the credential's expiry if the source
  // told it, and the epoch up
  abstract finished(
    connectionId: string,
    facts: { state: Json; expiresAt?: Date },
  ): Promise<void>;
}

export abstract class RunLog {
  // progress the hub counts itself, from Upsert and PutBlob (§8)
  abstract count(
    runId: string,
    counts: { upserts?: number; blobs?: number; bytes?: number },
  ): Promise<void>;
  // a failure the run reported; for rate_limited and down, retryAfter is
  // when the next run may start
  abstract failed(runId: string, fail: FailInput): Promise<void>;
  abstract finished(runId: string, facts: { expected?: number }): Promise<void>;
}
