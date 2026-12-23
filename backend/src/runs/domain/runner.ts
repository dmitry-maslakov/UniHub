import { createHash } from 'node:crypto';
import { RunInitiator, type Manifest } from '@app/connector-kit';

// How a connector's runs go (connectors-v3.md, §8): a built-in one's in the
// hub's own process, an external one's opened by the connector (OpenRun).
export interface Runner {
  id: string;
  transport: 'builtin' | 'grpc';
  trusted: boolean;
  manifest: Manifest | null;
}

// the hub starts its runs on a schedule and when asked (sync now) when it
// is built in and its manifest says so; one that decides itself opens its
// own (OpenRun), and a built-in one that does writes as its users ask
// (uploads, UserRuns). None of one before it described itself
export const hubStarts = (runner: Runner) =>
  runner.transport === 'builtin' &&
  runner.manifest?.initiator === RunInitiator.HUB;

// A connection's runs on the hub's schedule: every `everyMs`, at an offset
// its id gives, so a connector's connections spread over the period
export function scheduleOf(connectionId: string, everyMs: number) {
  const hash = createHash('sha256')
    .update(connectionId)
    .digest()
    .readUInt32BE(0);
  // BullMQ takes 0 for no offset and picks one by when the schedule was
  // set; a whole period is the same slots as none
  return { every: everyMs, offset: hash % everyMs || everyMs };
}
