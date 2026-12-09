import type { Run } from '@/entities/run';

// the badge colour of a run's status
export const statusColor = (status: Run['status']) =>
  ({
    queued: 'gray',
    running: 'blue',
    succeeded: 'green',
    partial: 'yellow',
    failed: 'red',
    cancelled: 'gray',
  })[status];

const REASONS = [
  'auth',
  'not_found',
  'forbidden',
  'rate_limited',
  'down',
] as const;

// the key of what a failed run says, by the code the source gave: a code
// this app doesn't know yet says the run failed
export const failKey = (code: Run['failCode']) =>
  `failed.${REASONS.find((reason) => reason === code) ?? 'other'}` as const;
