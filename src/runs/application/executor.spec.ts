import { once } from 'node:events';
import {
  HubRefusedError,
  type ConnectsSource,
  type RunContext,
} from '@app/plugin-sdk';
import { UnknownParentError, type RunWriter } from '../../catalog/contracts.js';
import { Executor } from './executor.js';
import { BuiltinRunners } from './ports.js';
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

// a built-in connector doing what `sync` says
const connector = (
  sync: (run: RunContext) => Promise<void>,
): ConnectsSource => ({
  configure: async () => ({ error: 'no' }),
  sync,
});

function setup(sync: (run: RunContext) => Promise<void>, name = 'wiki') {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const leases = new FakeLeases();
  const ports = new FakeConnections(
    [runner('wiki', 'builtin')],
    [connection('c1', 'wiki', { state: { page: 1 } })],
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
  const builtin = new (class extends BuiltinRunners {
    names = () => [name];
    find = (n: string) => (n === name ? connector(sync) : null);
  })();
  const executor = new Executor(
    runs,
    sessions,
    writer as unknown as RunWriter,
    builtin,
    config(),
  );
  return { repo, writer, runs, executor, metrics };
}

async function job(s: ReturnType<typeof setup>) {
  const run = (await s.runs.request('c1', 'manual'))!;
  return { runId: run.id, connectionId: 'c1' };
}

describe('Executor', () => {
  it("runs a built-in connector in process, writing as the run's connection, till its Finish", async () => {
    const s = setup(async (run) => {
      expect(run.connection).toMatchObject({
        id: 'c1',
        settings: { site: 'https://c1.example.edu' },
        secrets: { token: 'secret-c1' },
        state: { page: 1 },
      });
      await run.upsert({ key: 'wiki/course', type: 'course' });
      run.state = { page: 2 };
    });
    const j = await job(s);
    await s.executor.execute('wiki', j, never);

    expect(s.writer.calls.map((c) => [c.name, c.ctx.connectionId])).toEqual([
      ['upsert', 'c1'],
      ['finish', 'c1'],
    ]);
    expect(s.writer.calls[1].args[0]).toMatchObject({
      state: { page: 2 },
      partial: false,
    });
    expect(s.repo.rows.get(j.runId)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      tokenHash: null,
    });
    expect(s.metrics.ended_).toEqual([['wiki', 'succeeded']]);
  });

  it("gives the connector the writer's refusals as the hub's, as over the network", async () => {
    let refused: unknown;
    const s = setup(async (run) => {
      try {
        await run.upsert({ key: 'k', parent: 'p', type: 'page' });
        await run.flush();
      } catch (error) {
        refused = error;
      }
    });
    s.writer.upsert = async () => {
      throw new UnknownParentError('k', 'p');
    };
    await s.executor.execute('wiki', await job(s), never);
    expect(refused).toBeInstanceOf(HubRefusedError);
    expect((refused as HubRefusedError).reason).toBe('UNKNOWN_PARENT');
  });

  it('fails a run that broke before its Finish, and says so', async () => {
    const s = setup(async (run) => {
      await run.finish();
      throw new Error('a bug');
    });
    const j = await job(s);
    s.writer.finish = async () => {
      throw new Error('the database is away');
    };
    await expect(s.executor.execute('wiki', j, never)).rejects.toThrow(
      'the database is away',
    );
    expect(s.repo.rows.get(j.runId)).toMatchObject({
      status: 'failed',
      failMessage: 'the database is away',
    });
  });

  it('lets go of a run as it was when the hub stops it', async () => {
    const stop = new AbortController();
    const s = setup(async (run) => {
      setTimeout(() => stop.abort('shutdown'), 1);
      await once(run.signal, 'abort');
      run.signal.throwIfAborted();
    });
    const j = await job(s);
    await expect(s.executor.execute('wiki', j, stop.signal)).rejects.toBe(
      'shutdown',
    );
    expect(s.repo.rows.get(j.runId)!.status).toBe('running');
  });

  it('fails a run of a connector that is not here', async () => {
    const s = setup(async () => {}, 'other');
    const j = await job(s);
    await s.executor.execute('wiki', j, never);
    expect(s.repo.rows.get(j.runId)).toMatchObject({
      status: 'failed',
      failMessage: 'no built-in connector of that name runs here',
    });
  });
});
