import { Test } from '@nestjs/testing';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { ClsModule } from 'nestjs-cls';
import {
  HubRefusedError,
  RunContext,
  type RunConnection,
} from '@app/plugin-sdk';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import {
  InMemoryConnections,
  InMemoryRunLog,
  InMemoryRunStore,
} from '../../catalog/application/run-writer.fakes.js';
import {
  ConnectionFacts,
  RunLog,
} from '../../catalog/application/run.ports.js';
import { RunStore } from '../../catalog/domain/run/run.store.js';
import { catalogConfig } from '../../catalog/catalog.config.js';
import { RunWriter, type RunCtx } from '../../catalog/contracts.js';
import { BlobStore } from '../../storage/contracts.js';
import { InProcessRunPort } from './in-process-port.js';
import { RunSessions, type RunSession } from './run-sessions.js';
import {
  connection as runConnection,
  FakeConnections,
  FakeLeases,
  FakeMetrics,
  FakeQueue,
  InMemoryRuns,
  runner,
} from './runs.fakes.js';

async function setup() {
  const store = new InMemoryRunStore();
  const connections = new InMemoryConnections();
  const log = new InMemoryRunLog();
  const blobs = new InMemoryBlobs({ maxBytes: 100 });
  const module = await Test.createTestingModule({
    imports: [
      ClsModule.forRoot({
        plugins: [
          new ClsPluginTransactional({
            adapter: new NoOpTransactionalAdapter({
              tx: {},
              disableWarning: true,
            }),
          }),
        ],
      }),
    ],
    providers: [
      RunWriter,
      { provide: RunStore, useValue: store },
      { provide: ConnectionFacts, useValue: connections },
      { provide: RunLog, useValue: log },
      { provide: BlobStore, useValue: blobs },
      {
        provide: catalogConfig.KEY,
        useValue: { personalMaxItems: 2, personalMaxBytes: 100 },
      },
    ],
  }).compile();
  await module.init();
  const writer = module.get(RunWriter);
  // runs' side: the connections as runs sees them, their state the one a
  // Finish is checked against
  const ports = new FakeConnections([runner('wiki', 'builtin')]);
  const sessions = new RunSessions(
    new InMemoryRuns(),
    new FakeQueue(),
    new FakeLeases(),
    ports,
    writer,
    new FakeMetrics(),
  );
  return { writer, sessions, ports, store, connections, log, blobs };
}

const connection = (
  id: string,
  state: RunConnection['state'] = null,
): RunConnection => ({
  id,
  kind: 'token',
  settings: {},
  secrets: {},
  state,
});

const runCtx = (connectionId: string, trusted = true): RunCtx => ({
  runId: `run-of-${connectionId}`,
  connectionId,
  space: trusted ? 'wiki' : `p:${connectionId}`,
  trusted,
  topType: 'course',
});

type Setup = Awaited<ReturnType<typeof setup>>;

// A built-in connector's run as the Executor makes it: its session held by
// the hub's own worker, its calls over the writer in process
function inProcessRun(
  { writer, sessions, ports }: Setup,
  ctx: RunCtx,
  conn: RunConnection,
  signal: AbortSignal,
) {
  ports.connections.set(
    conn.id,
    runConnection(conn.id, 'wiki', {
      space: ctx.space,
      trusted: ctx.trusted,
      state: conn.state,
    }),
  );
  const session: RunSession = {
    ctx,
    connectorId: 'wiki',
    lease: { kind: 'process' },
  };
  return new RunContext(
    conn,
    new InProcessRunPort(writer, sessions, session),
    signal,
  );
}

describe('InProcessRunPort', () => {
  it("writes a built-in connector's run as any connector's: the hub's rules, over the writer", async () => {
    const hub = await setup();
    const run = inProcessRun(
      hub,
      runCtx('A'),
      connection('A', { at: 1 }),
      new AbortController().signal,
    );
    await run.upsert({ key: 'c1', type: 'course', title: 'C' });
    await run.scope('c1', async () => {
      expect(
        await run.content(
          { key: 'f1', parent: 'c1', type: 'file', contentId: 'f1@1' },
          async () => Buffer.from('pdf'),
        ),
      ).toBe('sent');
    });
    run.state = { at: 2 };
    await run.finish();

    expect([...hub.store.linksOf('A').keys()]).toEqual(['c1', 'f1']);
    expect([...hub.blobs.stored.keys()]).toEqual([sha256('pdf')]);
    expect(hub.connections.states.get('A')?.state).toEqual({ at: 2 });
  });

  it('says what the hub has, and downloads only once, as the others do', async () => {
    const hub = await setup();
    const open = (id: string, space: string) =>
      inProcessRun(
        hub,
        { ...runCtx(id), space },
        connection(id),
        new AbortController().signal,
      );
    const item = { key: 'f', type: 'file', contentId: 'f@1' };
    const fetch = vi.fn(async () => Buffer.from('pdf'));
    const a = open('A', 'wiki');
    expect(await a.content(item, fetch)).toBe('sent');
    await a.finish();
    expect(await open('B', 'wiki').content(item, fetch)).toBe('have');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses with the contract's reasons, as HubRefusedError", async () => {
    const hub = await setup();
    const run = inProcessRun(
      hub,
      runCtx('A', false),
      connection('A', { at: 1 }),
      new AbortController().signal,
    );
    await run.upsert({ key: 'x', parent: 'nope', type: 'file' });
    const orphan = await run.flush().catch((e) => e);
    expect(orphan).toBeInstanceOf(HubRefusedError);
    expect(orphan.reason).toBe('UNKNOWN_PARENT');

    await run.upsert(
      { key: 'a', type: 'course' },
      { key: 'b', type: 'course' },
      { key: 'c', type: 'course' },
    );
    expect(await run.flush().catch((e) => e.reason)).toBe('QUOTA');
  });

  it("refuses the Finish of a run whose connection's state moved on, as RUN_LOST", async () => {
    const hub = await setup();
    const run = inProcessRun(
      hub,
      runCtx('B'),
      connection('B', { at: 1 }),
      new AbortController().signal,
    );
    // another run saved its state while this one was going
    hub.ports.connections.get('B')!.state = { at: 5 };
    run.state = { at: 2 };
    expect(await run.finish().catch((e) => e.reason)).toBe('RUN_LOST');
    expect(hub.connections.states.get('B')).toBeUndefined();
  });

  it('hears the run stopped through its signal: the worker lost its lease', async () => {
    const hub = await setup();
    const stop = new AbortController();
    const run = inProcessRun(hub, runCtx('A'), connection('A'), stop.signal);
    stop.abort();
    await expect(run.upsert({ key: 'a', type: 'course' })).rejects.toThrow();
  });
});
