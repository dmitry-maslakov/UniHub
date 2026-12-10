import { createHash } from 'node:crypto';
import { Delivery, RunInitiator, type Manifest } from '@app/connector-kit';

// How a connector's runs go (connectors-v3.md, §8): who decides when, and
// how a run reaches it. The hub knows no source; it reads both from the
// connector's manifest, and runs a built-in connector in its own process.

// in-process: a built-in one, run by the hub's executor; push: the hub
// calls Sync; pull: the connector takes its runs (NextRun, OpenRun)
export type RunWay = 'in-process' | 'push' | 'pull';

export interface Runner {
  id: string;
  transport: 'builtin' | 'grpc' | 'http';
  trusted: boolean;
  // its sync runs confirm its links; false for one with none to run (a
  // connector its users write to themselves, as uploads)
  confirms: boolean;
  manifest: Manifest | null;
}

export function wayOf(runner: Runner): RunWay {
  if (runner.transport === 'builtin') return 'in-process';
  return runner.manifest?.delivery === Delivery.PUSH ? 'push' : 'pull';
}

// the hub starts its runs on a schedule and when asked (sync now), a
// built-in one's always; one that decides itself opens its own (OpenRun).
// None of an external one before it described itself, nor of one with no
// sync runs (confirms false): what its connections hold, their users write
export const hubStarts = (runner: Runner) =>
  runner.confirms &&
  (runner.transport === 'builtin' ||
    runner.manifest?.initiator === RunInitiator.HUB);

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
