import { Delivery, RunInitiator } from '@app/connector-kit';
import { PushRuns } from './push-runs.js';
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

function setup() {
  const repo = new InMemoryRuns();
  const queue = new FakeQueue();
  const ports = new FakeConnections(
    [runner('teams', 'http', RunInitiator.HUB, Delivery.PUSH)],
    ['c1', 'c2', 'c3'].map((id) => connection(id, 'teams')),
  );
  const runs = new Runs(
    repo,
    queue,
    new FakeLeases(),
    ports,
    new FakeMetrics(),
    config(),
  );
  const push = new PushRuns(
    runs,
    queue,
    ports,
    config({ RUN_CONCURRENCY: '2' }),
  );
  return { repo, queue, ports, runs, push };
}

describe('PushRuns', () => {
  it('hands each waiting run to the connector (Sync), so many going at once', async () => {
    const s = setup();
    for (const id of ['c1', 'c2', 'c3']) await s.runs.request(id, 'schedule');

    expect(await s.push.pushNext('teams', never)).toBe(true);
    expect(await s.push.pushNext('teams', never)).toBe(true);
    // two going: the third waits
    expect(await s.push.pushNext('teams', never)).toBe(false);
    expect(s.ports.pushed.map((p) => p.grant.connection!.id)).toEqual([
      'c1',
      'c2',
    ]);
    expect(s.queue.waiting.get('teams')).toHaveLength(1);
  });

  it('fails a run the connector did not take, its job done with', async () => {
    const s = setup();
    const run = (await s.runs.request('c1', 'schedule'))!;
    s.ports.refuse = new Error('connection refused');

    expect(await s.push.pushNext('teams', never)).toBe(true);
    expect(s.repo.rows.get(run.id)).toMatchObject({
      status: 'failed',
      failMessage: 'the connector did not take the run: connection refused',
    });
    expect(await s.queue.running('teams')).toBe(0);
  });

  it('hands out nothing when nothing waits', async () => {
    expect(await setup().push.pushNext('teams', never)).toBe(false);
  });
});
