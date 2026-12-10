import { RunInitiator } from '@app/connector-kit';
import type { RunWriter } from '../../catalog/contracts.js';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
} from '../domain/errors.js';
import { RunSessions } from './run-sessions.js';
import {
  config,
  connection,
  fakeWriter,
  FakeConnections,
  FakeLeases,
  FakeMetrics,
  FakeQueue,
  InMemoryRuns,
  runner,
} from './runs.fakes.js';
import { UserRuns } from './user-runs.js';

function setup(env: Record<string, string> = {}) {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections(
    [
      {
        ...runner('uploads', 'builtin', RunInitiator.CONNECTOR),
        trusted: false,
      },
    ],
    [
      connection('u1', 'uploads', {
        space: 'p:u1',
        trusted: false,
        state: {},
      }),
    ],
  );
  const metrics = new FakeMetrics();
  const writer = fakeWriter();
  const sessions = new RunSessions(
    repo,
    queue,
    leases,
    ports,
    writer as unknown as RunWriter,
    metrics,
  );
  const users = new UserRuns(
    repo,
    leases,
    ports,
    sessions,
    writer as unknown as RunWriter,
    metrics,
    config(env),
  );
  return { repo, leases, ports, metrics, writer, users };
}

describe('UserRuns', () => {
  it('write as a run of the connection, in its space, and finish it', async () => {
    const s = setup();
    const ctx = await s.users.run('u1', async (ctx) => {
      await (s.writer as unknown as RunWriter).upsert(ctx, []);
      return ctx;
    });

    expect(ctx).toMatchObject({
      connectionId: 'u1',
      space: 'p:u1',
      trusted: false,
      topType: 'course',
    });
    expect(s.repo.rows.get(ctx.runId)).toMatchObject({
      trigger: 'user',
      status: 'succeeded',
      jobId: null,
      tokenHash: null,
    });
    expect(s.writer.calls.map((c) => c.name)).toEqual(['upsert', 'finish']);
    // the state the connector's runs left stays
    expect(s.writer.calls[1].args[0]).toEqual({ state: {} });
    expect(await s.leases.held(ctx.runId)).toBe(false);
    expect(s.metrics.ended_).toEqual([['uploads', 'succeeded']]);
  });

  it('fail the run when the write throws, letting go of what it held', async () => {
    const s = setup();
    let runId = '';
    const refused = new Error('over the quota');
    await expect(
      s.users.run('u1', async (ctx) => {
        runId = ctx.runId;
        throw refused;
      }),
    ).rejects.toBe(refused);

    expect(s.repo.rows.get(runId)).toMatchObject({
      status: 'failed',
      failMessage: 'over the quota',
    });
    // a partial Finish: the caches of access let go of, nothing applied
    expect(s.writer.calls).toEqual([
      expect.objectContaining({
        name: 'finish',
        args: [{ state: {}, partial: true }],
      }),
    ]);
    expect(await s.leases.held(runId)).toBe(false);
    expect(s.metrics.ended_).toEqual([['uploads', 'failed']]);
  });

  it('wait for the run going on the connection to end', async () => {
    const s = setup();
    let release!: () => void;
    const first = s.users.run(
      'u1',
      () => new Promise<void>((done) => (release = done)),
    );
    await vi.waitFor(() => expect(release).toBeDefined());
    const second = s.users.run('u1', async (ctx) => ctx.runId);
    setTimeout(() => release(), 100);

    await first;
    expect(s.repo.rows.get(await second)).toMatchObject({
      status: 'succeeded',
    });
  });

  it('refuse a write once the run going outlasts the wait', async () => {
    const s = setup({ RUN_USER_WAIT_SECONDS: '0' });
    let release!: () => void;
    const first = s.users.run(
      'u1',
      () => new Promise<void>((done) => (release = done)),
    );
    await vi.waitFor(() => expect(release).toBeDefined());

    await expect(s.users.run('u1', async () => undefined)).rejects.toThrow(
      RunActiveError,
    );
    release();
    await first;
  });

  it('renew the lease while the write goes, and no more once it ended', async () => {
    vi.useFakeTimers();
    try {
      const s = setup();
      const renew = vi.spyOn(s.leases, 'renew');
      let release!: () => void;
      const going = s.users.run(
        'u1',
        () => new Promise<void>((done) => (release = done)),
      );
      await vi.waitFor(() => expect(release).toBeDefined());
      // a lease of 600 s: a renewal every 200 s
      await vi.advanceTimersByTimeAsync(600_000);
      expect(renew).toHaveBeenCalledTimes(3);
      release();
      await going;
      await vi.advanceTimersByTimeAsync(600_000);
      expect(renew).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuse a connection gone, or one that reads nothing now', async () => {
    const s = setup();
    await expect(s.users.run('gone', async () => 1)).rejects.toThrow(
      NoRunnableConnectionError,
    );
    s.ports.connections.get('u1')!.status = 'disabled';
    await expect(s.users.run('u1', async () => 1)).rejects.toThrow(
      ConnectionInactiveError,
    );
  });
});
