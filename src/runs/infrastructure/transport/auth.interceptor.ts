import {
  Code,
  ConnectError,
  createContextKey,
  type HandlerContext,
  type Interceptor,
} from '@connectrpc/connect';
import { Hub } from '@app/connector-kit';
import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ConnectorOfKeyQuery } from '../../../connections/contracts.js';
import type { RunCtx } from '../../../catalog/contracts.js';
import { RunAccess } from '../../application/run-access.js';
import { KeyThrottle } from './key-throttle.js';

// Who a call is made by (connectors-v3.md, §8): a connector, by its key, for
// the calls that ask the hub for work; a run, by its token, for the calls
// that write what the run found. A run's calls write to its connection
// alone, whatever the call says.
export type Caller =
  { kind: 'connector'; connectorId: string } | { kind: 'run'; run: RunCtx };

const CALLER = createContextKey<Caller | undefined>(undefined, {
  description: 'who made the call',
});

// the calls a connector makes with its key; every other is a run's
const KEY_CALLS: ReadonlySet<string> = new Set([
  Hub.method.announce.name,
  Hub.method.nextRun.name,
  Hub.method.connections.name,
  Hub.method.openRun.name,
]);

export const RUN_TOKEN_PREFIX = 'rt_';

const unauthenticated = () =>
  new ConnectError('no valid key or token', Code.Unauthenticated);

// the bearer's text, undefined for a header that carries none
export const bearerOf = (header: string | null | undefined) =>
  /^Bearer (\S+)$/i.exec(header ?? '')?.[1];

@Injectable()
export class CallerAuth {
  constructor(
    private readonly queries: QueryBus,
    private readonly access: RunAccess,
    private readonly throttle: KeyThrottle,
  ) {}

  // The connector a key is of, the call counted; Unauthenticated for any
  // other text
  async connectorOf(token: string | undefined) {
    const connectorId = token
      ? await this.queries.execute(new ConnectorOfKeyQuery(token))
      : null;
    if (!connectorId) throw unauthenticated();
    await this.throttle.hit(`key:${connectorId}`);
    return connectorId;
  }

  // The run a token is of, its lease renewed by the call; Unauthenticated
  // for any other text, RunLostError for a run whose lease is gone
  async runOf(token: string | undefined) {
    const run = token?.startsWith(RUN_TOKEN_PREFIX)
      ? await this.access.resolve(token)
      : null;
    if (!run) throw unauthenticated();
    await this.throttle.hit(`run:${run.runId}`);
    return run;
  }
}

// Finds who a call is by, from its Authorization header and which call it
// is, before the call runs; the call reads it with connectorOf() or runOf()
export const authInterceptor =
  (auth: CallerAuth): Interceptor =>
  (next) =>
  async (req) => {
    const token = bearerOf(req.header.get('authorization'));
    req.contextValues.set(
      CALLER,
      KEY_CALLS.has(req.method.name)
        ? { kind: 'connector', connectorId: await auth.connectorOf(token) }
        : { kind: 'run', run: await auth.runOf(token) },
    );
    return next(req);
  };

export function connectorOf(context: HandlerContext) {
  const caller = context.values.get(CALLER);
  if (caller?.kind !== 'connector') throw unauthenticated();
  return caller.connectorId;
}

export function runOf(context: HandlerContext) {
  const caller = context.values.get(CALLER);
  if (caller?.kind !== 'run') throw unauthenticated();
  return caller.run;
}
