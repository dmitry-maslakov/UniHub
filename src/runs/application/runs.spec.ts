import { RunInitiator } from '@app/connector-kit';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
} from '../domain/errors.js';
import { hashOfToken } from '../domain/run-token.js';
import { Run } from '../domain/run.js';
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

function setup(env: Record<string, string> = {}) {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections(
    [runner('wiki', 'builtin'), runner('acs', 'grpc', RunInitiator.CONNECTOR)],
    [
      connection('c1', 'wiki'),
      connection('c2', 'wiki'),
      connection('o1', 'acs'),
    ],
  );
  const metrics = new FakeMetrics();
  const runs = new Runs(repo, queue, leases, ports, metrics, config(env));
  // the hub's executor takes the next job of wiki's queue
  const take = () => runs.take('wiki', queue.next('wiki')!);
  return { repo, queue, leases, ports, metrics, runs, take };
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
      expect(queue.waiting.get('wiki')).toEqual([
        { runId: run.id, connectionId: 'c1', jobId: run.id, delayMs: 0 },
      ]);
      // the one waiting stands
      expect(await runs.request('c1', 'schedule')).toBeNull();
      expect(queue.waiting.get('wiki')).toHaveLength(1);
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
      const delay = queue.waiting.get('wiki')![1].delayMs;
      expect(delay).toBeGreaterThan(55_000);
      expect(delay).toBeLessThanOrEqual(60_000);
    });

    it('cancel a run whose connection reads nothing since', async () => {
      const { runs, repo, ports, metrics, take } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      ports.connections.get('c1')!.status = 'rejected';

      expect(await take()).toBeNull();
      expect(repo.rows.get(run.id)!.status).toBe('cancelled');
      expect(metrics.ended_).toEqual([['wiki', 'cancelled']]);
    });

    it('never take one run twice: a save over a status that moved on is refused', async () => {
      const { runs, repo } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      const job = { runId: run.id, connectionId: 'c1' };
      const [a, b] = await Promise.all([
        runs.take('wiki', job),
        runs.take('wiki', job),
      ]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      expect(repo.rows.get(run.id)!.attempt).toBe(1);
    });

    it('are taken again once lost, and failed once taken as often as they may be', async () => {
      const { runs, repo, metrics } = setup({ RUN_MAX_ATTEMPTS: '2' });
      const run = (await runs.request('c1', 'schedule'))!;
      const job = { runId: run.id, connectionId: 'c1' };
      for (let attempt = 1; attempt <= 2; attempt++) {
        expect(await runs.take('wiki', job)).not.toBeNull();
        expect(repo.rows.get(run.id)!.attempt).toBe(attempt);
        await runs.lost(run.id);
        expect(repo.rows.get(run.id)!.status).toBe('queued');
      }
      expect(await runs.take('wiki', job)).toBeNull();
      expect(repo.rows.get(run.id)).toMatchObject({ status: 'failed' });
      expect(metrics.ended_).toEqual([['wiki', 'failed']]);
    });
  });

  describe('OpenRun', () => {
    it('opens a run in the same table, going at once, its lease held apart', async () => {
      const { runs, repo, leases } = setup();
      const grant = await runs.open('acs', 'o1');

      expect(repo.rows.get(grant.runId)).toMatchObject({
        connectionId: 'o1',
        trigger: 'connector',
        status: 'running',
        jobId: null,
        tokenHash: hashOfToken(grant.token),
      });
      expect(grant.connection).toMatchObject({
        id: 'o1',
        settingsJson: JSON.stringify({ site: 'https://o1.example.edu' }),
        secretsJson: JSON.stringify({ token: 'secret-o1' }),
        // none before its first run saved one
        stateJson: '',
      });
      expect(await leases.held(grant.runId)).toBe(true);
      await expect(runs.open('acs', 'o1')).rejects.toThrow(RunActiveError);
    });

    it("refuses another connector's connection, and one that reads nothing now", async () => {
      const { runs, ports } = setup();
      await expect(runs.open('acs', 'c1')).rejects.toThrow(
        NoRunnableConnectionError,
      );
      await expect(runs.open('acs', 'gone')).rejects.toThrow(
        NoRunnableConnectionError,
      );
      ports.connections.get('o1')!.status = 'disabled';
      await expect(runs.open('acs', 'o1')).rejects.toThrow(
        ConnectionInactiveError,
      );
    });

    it('fails the runs whose lease ran out, and keeps no silent one alive by its looks', async () => {
      const { runs, repo, leases, metrics } = setup();
      const grant = await runs.open('acs', 'o1');
      const tick = leases.leaseMs / 4;
      for (let i = 0; i < 3; i++) {
        leases.advance(tick);
        await runs.reapOpened();
        expect(repo.rows.get(grant.runId)!.status).toBe('running');
      }
      leases.advance(tick);
      await runs.reapOpened();
      expect(repo.rows.get(grant.runId)).toMatchObject({
        status: 'failed',
        failMessage: 'it called the hub for none of its lease',
      });
      expect(metrics.ended_).toEqual([['acs', 'failed']]);
      expect(await leases.held(grant.runId)).toBe(false);
      // its connection may open another
      await expect(runs.open('acs', 'o1')).resolves.toBeTruthy();
    });

    it('keeps a run going that calls the hub', async () => {
      const { runs, repo, leases } = setup();
      const grant = await runs.open('acs', 'o1');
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
    ports.connections.set(
      'o2',
      connection('o2', 'acs', { status: 'rejected' }),
    );
    expect(await runs.connectionsOf('acs')).toEqual([
      { id: 'o1', kind: 'site', settings: { site: 'https://o1.example.edu' } },
    ]);
  });

  describe('recovered at start', () => {
    it('queues again the jobs of queued runs, once', async () => {
      const { runs, queue } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      await runs.recover();
      expect(queue.waiting.get('wiki')!.map((j) => j.runId)).toEqual([run.id]);

      queue.waiting.clear();
      await runs.recover();
      expect(queue.waiting.get('wiki')!.map((j) => j.runId)).toEqual([run.id]);
    });

    it('lets a run going wait again once its job is gone, so its connection is free', async () => {
      const { runs, repo, queue, take } = setup();
      const run = (await runs.request('c1', 'schedule'))!;
      await take();
      await runs.recover();
      expect(repo.rows.get(run.id)!.status).toBe('running');

      queue.lose(run.id);
      await runs.recover();
      expect(repo.rows.get(run.id)!.status).toBe('queued');
      expect(queue.waiting.get('wiki')!.map((j) => j.runId)).toEqual([run.id]);
    });

    it('fails a queued run of an external connector, as nothing takes its job', async () => {
      const { runs, repo, queue } = setup();
      const run = Run.queue('o1', 'schedule', new Date());
      await repo.add(run);
      await runs.recover();
      expect(repo.rows.get(run.id)!.status).toBe('failed');
      expect(queue.waiting.size).toBe(0);
    });

    it('leaves the runs connectors opened to their leases', async () => {
      const { runs, repo, queue } = setup();
      const grant = await runs.open('acs', 'o1');
      await runs.recover();
      expect(repo.rows.get(grant.runId)!.status).toBe('running');
      expect(queue.waiting.size).toBe(0);
    });
  });
});
