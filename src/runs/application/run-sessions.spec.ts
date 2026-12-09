import { stableHash } from '@app/connector-kit';
import type { RunWriter } from '../../catalog/contracts.js';
import { RunLostError } from '../domain/errors.js';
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
import { Runs } from './runs.js';

const never = new AbortController().signal;

function setup() {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections(
    [runner('acs')],
    [
      connection('c1', 'acs', { space: 'acs', state: { cursor: 1 } }),
      connection('c2', 'acs'),
    ],
  );
  const metrics = new FakeMetrics();
  const writer = fakeWriter();
  const runs = new Runs(repo, queue, leases, ports, metrics, config());
  const sessions = new RunSessions(
    repo,
    queue,
    leases,
    ports,
    writer as unknown as RunWriter,
    metrics,
  );
  return { repo, queue, leases, ports, metrics, writer, runs, sessions };
}

// a run of c1 taken by NextRun: its grant
async function taken(s: ReturnType<typeof setup>, id = 'c1') {
  await s.runs.request(id, 'schedule');
  return (await s.runs.next('acs', 0, never))!;
}

describe('RunSessions', () => {
  it("give a token's run, writing as its connection alone, in its space", async () => {
    const s = setup();
    const grant = await taken(s);
    await taken(s, 'c2');

    const session = await s.sessions.open(grant.token);
    expect(session.ctx).toEqual({
      runId: grant.runId,
      connectionId: 'c1',
      space: 'acs',
      trusted: true,
      topType: 'course',
    });
    expect(session.connectorId).toBe('acs');
  });

  it('refuse a token of no run, of one that ended, or whose lease ran out', async () => {
    const s = setup();
    await expect(s.sessions.open('nonsense')).rejects.toThrow(RunLostError);
    await expect(s.sessions.open('rt_' + 'a'.repeat(43))).rejects.toThrow(
      RunLostError,
    );

    const grant = await taken(s);
    await s.sessions.open(grant.token);
    // BullMQ's stalled check took the job back
    s.queue.expire(grant.runId, { runId: grant.runId, connectionId: 'c1' });
    await expect(s.sessions.open(grant.token)).rejects.toThrow(
      'its lease ran out',
    );
  });

  it('finish a run as its Finish says, its job done with, its token good no longer', async () => {
    const s = setup();
    const grant = await taken(s);
    const session = await s.sessions.open(grant.token);

    await s.sessions.finish(session, { state: { cursor: 2 }, partial: true });
    expect(s.writer.calls.map((c) => [c.name, c.args])).toEqual([
      ['finish', [{ state: { cursor: 2 }, partial: true }]],
    ]);
    expect(s.repo.rows.get(grant.runId)).toMatchObject({
      status: 'partial',
      tokenHash: null,
    });
    expect(s.queue.done_).toEqual([grant.runId]);
    expect(s.metrics.ended_).toEqual([['acs', 'partial']]);
    await expect(s.sessions.open(grant.token)).rejects.toThrow(RunLostError);
  });

  it('finish failed a run that failed its whole connection', async () => {
    const s = setup();
    const grant = await taken(s);
    s.repo.failed(grant.runId, { failCode: 'auth', failScope: null });
    await s.sessions.finish(await s.sessions.open(grant.token), {
      state: null,
    });
    expect(s.repo.rows.get(grant.runId)!.status).toBe('failed');
  });

  it("refuse a Finish whose run began with a state the connection doesn't have", async () => {
    const s = setup();
    const grant = await taken(s);
    const session = await s.sessions.open(grant.token);
    await expect(
      s.sessions.finish(session, {
        state: {},
        expectedState: stableHash({ cursor: 0 }),
      }),
    ).rejects.toThrow("its connection's state moved on");
    expect(s.writer.calls).toEqual([]);

    await s.sessions.finish(session, {
      state: {},
      expectedState: stableHash({ cursor: 1 }),
    });
    expect(s.repo.rows.get(grant.runId)!.status).toBe('succeeded');
  });

  it("hold an opened run's lease by its calls, and let it go at its Finish", async () => {
    const s = setup();
    const grant = await s.runs.open('acs', 'c2');
    const session = await s.sessions.open(grant.token);
    expect(session.lease).toEqual({ kind: 'opened', runId: grant.runId });

    await s.sessions.finish(session, { state: null });
    expect(await s.leases.held(grant.runId)).toBe(false);
    expect(s.repo.rows.get(grant.runId)!.status).toBe('succeeded');
  });
});
