import { describe, expect, it } from 'vitest';
import {
  FIRST_RUN_COURSES_POLL_MS,
  RUN_POLL_MS,
  firstRunOf,
  isFirstRun,
  latestOf,
  needsAttention,
  needsReconnect,
  progressOf,
  whileFirstRun,
  whileRunning,
  type Run,
} from './run-state';

const run = (over: Partial<Run> = {}): Run => ({
  id: 'r1',
  connectionId: 'c1',
  trigger: 'schedule',
  status: 'succeeded',
  attempt: 1,
  createdAt: '2026-12-09T10:00:00Z',
  startedAt: null,
  finishedAt: null,
  upserts: 0,
  blobs: 0,
  bytes: 0,
  expected: null,
  failCode: null,
  failScope: null,
  failMessage: null,
  retryAfter: null,
  ...over,
});

describe('the latest run', () => {
  it('is the first of the newest-first list', () => {
    expect(latestOf([run({ id: 'a' }), run({ id: 'b' })])?.id).toBe('a');
    expect(latestOf([])).toBeUndefined();
    expect(latestOf(undefined)).toBeUndefined();
  });
});

describe('a first run', () => {
  it('is the only run so far, and going', () => {
    expect(isFirstRun([run({ status: 'queued' })])).toBe(true);
    expect(isFirstRun([run({ status: 'running' })])).toBe(true);
    expect(isFirstRun([run({ status: 'succeeded' })])).toBe(false);
    expect(
      isFirstRun([run({ status: 'running' }), run({ status: 'failed' })]),
    ).toBe(false);
    expect(isFirstRun([])).toBe(false);
    expect(isFirstRun(undefined)).toBe(false);
  });

  it('names the connection read for the first time', () => {
    const connections = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];
    const runs: Record<string, Run[]> = {
      a: [run({ status: 'succeeded' })],
      b: [run({ status: 'running' })],
    };
    expect(firstRunOf(connections, (id) => runs[id])?.label).toBe('B');
    expect(firstRunOf(connections, () => undefined)).toBeUndefined();
    expect(firstRunOf(undefined, () => undefined)).toBeUndefined();
  });

  it('asks for the courses every 30 s while one goes on, then stops', () => {
    expect(whileFirstRun({})).toBe(FIRST_RUN_COURSES_POLL_MS);
    expect(FIRST_RUN_COURSES_POLL_MS).toBe(30_000);
    expect(whileFirstRun(undefined)).toBe(false);
  });
});

describe('polling runs', () => {
  it('goes on while the latest run is queued or running', () => {
    expect(whileRunning([run({ status: 'queued' })])).toBe(RUN_POLL_MS);
    expect(whileRunning([run({ status: 'running' })])).toBe(RUN_POLL_MS);
    expect(whileRunning([run({ status: 'partial' })])).toBe(false);
    expect(whileRunning(undefined)).toBe(false);
  });
});

describe('progress', () => {
  it('is the share of the expected things sent, at most 100', () => {
    expect(progressOf(run({ upserts: 25, expected: 100 }))).toBe(25);
    expect(progressOf(run({ upserts: 150, expected: 100 }))).toBe(100);
  });

  it('is none without an estimate', () => {
    expect(progressOf(run({ upserts: 25, expected: null }))).toBeNull();
    expect(progressOf(run({ upserts: 25, expected: 0 }))).toBeNull();
  });
});

describe('a refused credential', () => {
  it('asks the user to connect again, for auth only', () => {
    expect(needsReconnect(run({ failCode: 'auth' }))).toBe(true);
    expect(needsReconnect(run({ failCode: 'down' }))).toBe(false);
    expect(needsReconnect(run())).toBe(false);
  });
});

describe('a run worth telling of', () => {
  it('is one going, partial or failed', () => {
    expect(needsAttention(run({ status: 'running' }))).toBe(true);
    expect(needsAttention(run({ status: 'queued' }))).toBe(true);
    expect(needsAttention(run({ status: 'partial' }))).toBe(true);
    expect(needsAttention(run({ status: 'failed' }))).toBe(true);
    expect(needsAttention(run({ status: 'succeeded' }))).toBe(false);
    expect(needsAttention(run({ status: 'cancelled' }))).toBe(false);
  });
});
