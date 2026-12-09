import { notBefore, Run, runState } from './run.js';

const now = new Date('2026-12-09T12:00:00Z');
const later = new Date('2026-12-09T12:05:00Z');

// a run with the failure its writer recorded
const failed = (
  run: Run,
  failCode: 'auth' | 'down',
  failScope: string | null,
) => Run.restore({ ...run.snapshot, failCode, failScope });

describe('Run', () => {
  it('waits when the hub asks for it, and goes once taken with its token', () => {
    const run = Run.queue('c', 'schedule', now);
    expect(run.snapshot).toMatchObject({
      status: 'queued',
      attempt: 0,
      jobId: run.id,
    });
    expect(run.active).toBe(true);

    expect(run.take('hash', later, 3)).toBe(true);
    expect(run.snapshot).toMatchObject({
      status: 'running',
      tokenHash: 'hash',
      attempt: 1,
      startedAt: later,
    });
  });

  it('goes at once when the connector opened it', () => {
    expect(Run.open('c', 'hash', now).snapshot).toMatchObject({
      trigger: 'connector',
      status: 'running',
      tokenHash: 'hash',
      attempt: 1,
      jobId: null,
    });
  });

  it('waits again when its lease ran out, its token good no longer', () => {
    const run = Run.queue('c', 'manual', now);
    run.take('hash', now, 3);
    run.lost();
    expect(run.snapshot).toMatchObject({ status: 'queued', tokenHash: null });
    expect(run.take('other', later, 3)).toBe(true);
    expect(run.snapshot.attempt).toBe(2);
  });

  it('fails once it was taken as often as it may be', () => {
    const run = Run.queue('c', 'manual', now);
    for (let i = 0; i < 2; i++) {
      expect(run.take('hash', now, 2)).toBe(true);
      run.lost();
    }
    expect(run.take('hash', later, 2)).toBe(false);
    expect(run.snapshot).toMatchObject({
      status: 'failed',
      finishedAt: later,
      failMessage: 'taken 2 times, its lease ran out each time',
    });
  });

  it('ends as its Finish says: succeeded, partial, or failed for a failure of the whole connection', () => {
    const run = () => {
      const r = Run.queue('c', 'manual', now);
      r.take('hash', now, 3);
      return r;
    };
    const ended = (r: Run, partial: boolean) => {
      r.finish(partial, later);
      return r.snapshot.status;
    };
    expect(ended(run(), false)).toBe('succeeded');
    expect(ended(run(), true)).toBe('partial');
    // a scope's failure leaves the rest of the run as it went
    expect(ended(failed(run(), 'down', 'course:1'), false)).toBe('succeeded');
    expect(ended(failed(run(), 'auth', null), true)).toBe('failed');
    const done = run();
    done.finish(false, later);
    expect(done.snapshot).toMatchObject({ tokenHash: null, finishedAt: later });
    expect(done.active).toBe(false);
  });

  it('is failed or cancelled by the hub only while it waits or goes', () => {
    const run = Run.queue('c', 'manual', now);
    run.fail('the connector could not be reached', later);
    expect(run.snapshot).toMatchObject({
      status: 'failed',
      failMessage: 'the connector could not be reached',
    });
    run.cancel(later);
    expect(run.snapshot.status).toBe('failed');
    expect(run.take('hash', later, 3)).toBe(false);

    const waiting = Run.queue('c', 'manual', now);
    waiting.cancel(later);
    expect(waiting.snapshot.status).toBe('cancelled');
  });
});

describe('notBefore', () => {
  it('is when the source told the last run to come back, while that is ahead', () => {
    const last = {
      ...Run.queue('c', 'manual', now).snapshot,
      retryAfter: later,
    };
    expect(notBefore(last, now)).toEqual(later);
    expect(notBefore(last, later)).toBeNull();
    expect(notBefore(null, now)).toBeNull();
  });
});

describe('runState', () => {
  it('is none before a run saved one, as the table keeps it', () => {
    expect(runState({})).toBeNull();
    expect(runState(null)).toBeNull();
    expect(runState({ cursor: 1 })).toEqual({ cursor: 1 });
    expect(runState([])).toEqual([]);
  });
});
