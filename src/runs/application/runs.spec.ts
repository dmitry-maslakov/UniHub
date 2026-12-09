import { RunInitiator } from '@app/connector-kit';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
} from '../domain/errors.js';
import { hashOfToken } from '../domain/run-token.js';
import {
  config,
  connection,
  FakeConnections,
  FakeLeases,
  FakeMetrics,
  FakeQueue,
  InMemoryRuns,
  runner,
} from './runs.fakes.js';
import { Runs } from './runs.js';

const never = new AbortController().signal;

function setup(
  runners = [runner('acs'), runner('own', 'grpc', RunInitiator.CONNECTOR)],
  connections = [
    connection('c1', 'acs'),
    connection('c2', 'acs'),
    connection('o1', 'own'),
  ],
  env: Record<string, string> = {},
) {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections(runners, connections);
  const metrics = new FakeMetrics();
  const runs = new Runs(repo, queue, leases, ports, metrics, config(env));
  return { repo, queue, leases, ports, metrics, runs };
}

describe('Runs', () => {
  describe('asked for by the hub', () => {
    it("are queued in their connector's queue, one per connection at a time", async () => {
      const { runs, repo, queue } = setup();
      const run = (await runs.request('c1', 'manual'))!;

      expect(repo.rows.get(run.id)).toMatchObject({
        status: 'queued',
        trigger: 'manual',
        jobId: run.id,
      });
      expect(queue.waiting.get('acs')).toEqual([
        { runId: run.id, connectionId: 'c1', jobId: run.id, delayMs: 0 },
      ]);
      // the one waiting stands
      expect(await runs.request('c1', 'schedule')).toBeNull();
      expect(queue.waiting.get('acs')).toHaveLength(1);
    });

    it('are none for a connection that reads nothing now, or of a connector that starts its own', async () => {
      const { runs, ports } = setup();
      ports.connections.get('c1')!.status = 'rejected';
      expect(await runs.request('c1', 'schedule')).toBeNull();
      expect(await runs.request('o1', 'manual')).toBeNull();
      expect(await runs.request('gone', 'manual')).toBeNull();
    });

    it('wait for when the source told the last run to come back', async () => {
      const { runs, repo, queue } = setup();
      const first = (await runs.request('c1', 'schedule'))!;
      const later = new Date(Date.now() + 60_000);
      repo.failed(first.id, {
        status: 'failed',
        finishedAt: new Date(),
        retryAfter: later,
      });

      await runs.request('c1', 'schedule');
      const delay = queue.waiting.get('acs')![1].delayMs;
      expect(delay).toBeGreaterThan(55_000);
      expect(delay).toBeLessThanOrEqual(60_000);
    });
  });

  describe('NextRun', () => {
    it('hands the run with a token whose hash holds its lease, the connection as the run sees it', async () => {
      const { runs, repo, queue } = setup();
      const run = (await runs.request('c1', 'schedule'))!;

      const grant = (await runs.next('acs', 0, never))!;
      expect(grant.runId).toBe(run.id);
      expect(grant.token).toMatch(/^rt_/);
      expect(grant.connection).toMatchObject({
        id: 'c1',
        kind: 'site',
        settingsJson: JSON.stringify({ site: 'https://c1.example.edu' }),
        secretsJson: JSON.stringify({ token: 'secret-c1' }),
        // none before its first run saved one
        stateJson: '',
      });
      const hash = hashOfToken(grant.token);
      expect(repo.rows.get(run.id)).toMatchObject({
        status: 'running',
        tokenHash: hash,
        attempt: 1,
      });
      expect(await queue.extend('acs', run.id, hash)).toBe(true);
    });

    it('answers none when nothing waits', async () => {
      expect(await setup().runs.next('acs', 0, never)).toBeNull();
    });

    it('gives the state the last run saved', async () => {
      const { runs, ports } = setup();
      ports.connections.get('c1')!.state = { cursor: 7 };
      await runs.request('c1', 'schedule');
      expect((await runs.next('acs', 0, never))!.connection!.stateJson).toBe(
        '{"cursor":7}',
      );
    });

    it('cancels a run whose connection reads nothing since, and hands the next one', async () => {
      const { runs, repo, queue, ports, metrics } = setup();
      const first = (await runs.request('c1', 'schedule'))!;
      const second = (await runs.request('c2', 'schedule'))!;
      ports.connections.get('c1')!.status = 'rejected';

      expect((await runs.next('acs', 0, never))!.runId).toBe(second.id);
      expect(repo.rows.get(first.id)!.status).toBe('cancelled');
      expect(queue.done_).toEqual([first.id]);
      expect(metrics.ended_).toEqual([['acs', 'cancelled']]);
    });

    it('never takes one run twice: a save over a status that moved on is refused', async () => {
      const { runs, repo } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      const job = { runId: run.id, connectionId: 'c1' };
      const [a, b] = await Promise.all([
        runs.take('acs', job, 'one'),
        runs.take('acs', job, 'two'),
      ]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      expect(repo.rows.get(run.id)!.attempt).toBe(1);
    });

    it('takes a run again once its lease ran out, and fails it once taken as often as it may be', async () => {
      const { runs, repo, queue, metrics } = setup(undefined, undefined, {
        RUN_MAX_ATTEMPTS: '2',
      });
      const run = (await runs.request('c1', 'schedule'))!;
      const job = { runId: run.id, connectionId: 'c1' };
      for (let attempt = 1; attempt <= 2; attempt++) {
        const grant = (await runs.next('acs', 0, never))!;
        expect(repo.rows.get(run.id)!.attempt).toBe(attempt);
        queue.expire(run.id, job);
        await runs.lost(run.id);
        expect(repo.rows.get(run.id)).toMatchObject({
          status: 'queued',
          tokenHash: null,
        });
        expect(
          await queue.extend('acs', run.id, hashOfToken(grant.token)),
        ).toBe(false);
      }

      expect(await runs.next('acs', 0, never)).toBeNull();
      expect(repo.rows.get(run.id)).toMatchObject({ status: 'failed' });
      expect(queue.done_).toEqual([run.id]);
      expect(metrics.ended_).toEqual([['acs', 'failed']]);
    });
  });

  describe('OpenRun', () => {
    it('opens a run in the same table, going at once, its lease held apart', async () => {
      const { runs, repo, leases } = setup();
      const grant = await runs.open('own', 'o1');

      expect(repo.rows.get(grant.runId)).toMatchObject({
        connectionId: 'o1',
        trigger: 'connector',
        status: 'running',
        jobId: null,
        tokenHash: hashOfToken(grant.token),
      });
      expect(await leases.held(grant.runId)).toBe(true);
      await expect(runs.open('own', 'o1')).rejects.toThrow(RunActiveError);
    });

    it("refuses another connector's connection, and one that reads nothing now", async () => {
      const { runs, ports } = setup();
      await expect(runs.open('own', 'c1')).rejects.toThrow(
        NoRunnableConnectionError,
      );
      await expect(runs.open('own', 'gone')).rejects.toThrow(
        NoRunnableConnectionError,
      );
      ports.connections.get('o1')!.status = 'disabled';
      await expect(runs.open('own', 'o1')).rejects.toThrow(
        ConnectionInactiveError,
      );
    });

    it('fails the runs whose lease ran out', async () => {
      const { runs, repo, leases, metrics } = setup();
      const grant = await runs.open('own', 'o1');
      await runs.reapOpened();
      expect(repo.rows.get(grant.runId)!.status).toBe('running');

      leases.advance(leases.leaseMs);
      await runs.reapOpened();
      expect(repo.rows.get(grant.runId)).toMatchObject({
        status: 'failed',
        failMessage: 'it called the hub for none of its lease',
      });
      expect(metrics.ended_).toEqual([['own', 'failed']]);
      expect(await leases.held(grant.runId)).toBe(false);
      // its connection may open another
      await expect(runs.open('own', 'o1')).resolves.toBeTruthy();
    });

    it("keeps no silent run alive by the reaper's looks", async () => {
      const { runs, repo, leases } = setup();
      const grant = await runs.open('own', 'o1');
      const tick = leases.leaseMs / 4;
      for (let i = 0; i < 3; i++) {
        leases.advance(tick);
        await runs.reapOpened();
        expect(repo.rows.get(grant.runId)!.status).toBe('running');
      }
      leases.advance(tick);
      await runs.reapOpened();
      expect(repo.rows.get(grant.runId)!.status).toBe('failed');
    });

    it('keeps a run going that calls the hub', async () => {
      const { runs, repo, leases } = setup();
      const grant = await runs.open('own', 'o1');
      for (let i = 0; i < 4; i++) {
        leases.advance(leases.leaseMs / 2);
        await leases.renew(grant.runId);
        await runs.reapOpened();
      }
      expect(repo.rows.get(grant.runId)!.status).toBe('running');
    });
  });

  it("lists the connector's connections that read now, without secrets or owners", async () => {
    const { runs, ports } = setup();
    ports.connections.get('c2')!.status = 'rejected';
    expect(await runs.connectionsOf('acs')).toEqual([
      { id: 'c1', kind: 'site', settings: { site: 'https://c1.example.edu' } },
    ]);
  });

  it('fails a run the hub cannot go on with, its job done with', async () => {
    const { runs, repo, queue } = setup();
    const run = (await runs.request('c1', 'schedule'))!;
    await runs.next('acs', 0, never);
    await runs.broke('acs', run.id, 'the connector did not take the run');

    expect(repo.rows.get(run.id)).toMatchObject({
      status: 'failed',
      failMessage: 'the connector did not take the run',
      tokenHash: null,
    });
    expect(queue.done_).toEqual([run.id]);
  });

  describe('recovered at start', () => {
    it('queues again the jobs of queued runs, once', async () => {
      const { runs, queue } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      await runs.recover();
      expect(queue.waiting.get('acs')!.map((j) => j.runId)).toEqual([run.id]);

      queue.waiting.clear();
      await runs.recover();
      expect(queue.waiting.get('acs')!.map((j) => j.runId)).toEqual([run.id]);
    });

    it('lets a run going wait again once its job is gone, so its connection is free', async () => {
      const { runs, repo, queue } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      await runs.next('acs', 0, never);
      await runs.recover();
      expect(repo.rows.get(run.id)!.status).toBe('running');

      queue.lose(run.id);
      await runs.recover();
      expect(repo.rows.get(run.id)).toMatchObject({
        status: 'queued',
        tokenHash: null,
      });
      expect(queue.waiting.get('acs')!.map((j) => j.runId)).toEqual([run.id]);
      expect(await runs.next('acs', 0, never)).toMatchObject({
        runId: run.id,
      });
    });

    it('leaves the runs connectors opened to their leases', async () => {
      const { runs, repo, queue } = setup();
      const grant = await runs.open('own', 'o1');
      await runs.recover();
      expect(repo.rows.get(grant.runId)!.status).toBe('running');
      expect(queue.waiting.size).toBe(0);
    });
  });
});
