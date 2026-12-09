import { Test } from '@nestjs/testing';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { ClsModule } from 'nestjs-cls';
import { stableHash } from '@app/connector-kit';
import { HubRefusedError, type RunConnection } from '@app/plugin-sdk';
import { InMemoryBlobs } from '../../../../test/in-memory-blobs.js';
import { sha256 } from '../../../../test/sha256.js';
import {
  InMemoryConnections,
  InMemoryRunLog,
  InMemoryRunStore,
} from '../../../catalog/application/run-writer.fakes.js';
import {
  ConnectionFacts,
  RunLog,
} from '../../../catalog/application/run.ports.js';
import { RunStore } from '../../../catalog/domain/run/run.store.js';
import { catalogConfig } from '../../../catalog/catalog.config.js';
import { RunWriter } from '../../../catalog/contracts.js';
import { BlobStore } from '../../../storage/contracts.js';
import { RunLostError } from '../../application/run-access.js';
import { inProcessRun } from './in-process.js';
import { FakeRunAccess, runCtx } from './transport.fixtures.js';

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
  return { writer: module.get(RunWriter), store, connections, log, blobs };
}

const connection = (id: string, state: RunConnection['state'] = null) => ({
  id,
  kind: 'token',
  settings: {},
  secrets: {},
  state,
});

describe('inProcessRun', () => {
  it("writes a built-in connector's run as any connector's: the hub's rules, over the writer", async () => {
    const { writer, store, connections, blobs } = await setup();
    const access = new FakeRunAccess();
    const run = inProcessRun(
      writer,
      access,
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

    expect([...store.linksOf('A').keys()]).toEqual(['c1', 'f1']);
    expect([...blobs.stored.keys()]).toEqual([sha256('pdf')]);
    expect(connections.states.get('A')?.state).toEqual({ at: 2 });
    // the state the run began with, checked as over the wire
    expect(access.expected).toEqual([
      { run: 'run-of-A', hash: stableHash({ at: 1 }) },
    ]);
  });

  it('says what the hub has, and downloads only once, as the others do', async () => {
    const { writer } = await setup();
    const access = new FakeRunAccess();
    const open = (id: string, space: string) =>
      inProcessRun(
        writer,
        access,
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
    const { writer } = await setup();
    const access = new FakeRunAccess();
    const run = inProcessRun(
      writer,
      access,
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

    const lost = inProcessRun(
      writer,
      access,
      runCtx('B'),
      connection('B', { at: 1 }),
      new AbortController().signal,
    );
    // the connection's state moved on while the run was going
    access.expectState = async () => {
      throw new RunLostError();
    };
    expect(await lost.finish().catch((e) => e.reason)).toBe('RUN_LOST');
  });

  it('refuses every call of a run whose lease is gone, as the network does', async () => {
    const { writer, store } = await setup();
    const access = new FakeRunAccess();
    const run = inProcessRun(
      writer,
      access,
      runCtx('A'),
      connection('A'),
      new AbortController().signal,
    );
    await run.upsert({ key: 'c1', type: 'course' });
    await run.flush();
    access.lostRuns.add('run-of-A');
    await run.upsert({ key: 'c2', type: 'course' });
    expect(await run.flush().catch((e) => e)).toBeInstanceOf(HubRefusedError);
    expect(await run.finish().catch((e) => e.reason)).toBe('RUN_LOST');
    expect([...store.linksOf('A').keys()]).toEqual(['c1']);
  });

  it('hears the run stopped through its signal', async () => {
    const { writer } = await setup();
    const stop = new AbortController();
    const run = inProcessRun(
      writer,
      new FakeRunAccess(),
      runCtx('A'),
      connection('A'),
      stop.signal,
    );
    stop.abort();
    await expect(run.upsert({ key: 'a', type: 'course' })).rejects.toThrow();
  });
});
