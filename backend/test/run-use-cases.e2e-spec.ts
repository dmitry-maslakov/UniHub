import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { RunInitiator, stableHash } from '@app/connector-kit';
import { HubRefusedError, RunContext } from '@app/plugin-sdk';
import { RunWriter, UnknownParentError } from '../src/catalog/contracts.js';
import { InProcessRunPort } from '../src/runs/application/in-process-port.js';
import {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
  RunLostError,
} from '../src/runs/domain/errors.js';
import { hashOfToken } from '../src/runs/domain/run-token.js';
import { Run } from '../src/runs/domain/run.js';
import { LOCK_MS } from '../src/runs/infrastructure/bullmq/run-queue.js';
import { RunRepository } from '../src/runs/infrastructure/run.repository.js';
import { runner, runsRig, type RunsRig } from './runs-rig.js';
import { sha256 } from './sha256.js';

// Runs' use cases on Postgres: Runs, RunSessions, UserRuns, the Executor
// and RunViews, with their runs in the Run table (runs-rig.ts)

const never = new AbortController().signal;
const runners = [
  runner('wiki', 'builtin'),
  runner('acs', 'grpc', RunInitiator.CONNECTOR),
  { ...runner('uploads', 'builtin', RunInitiator.CONNECTOR), trusted: false },
];

describe('runs on Postgres', () => {
  let rig: RunsRig;
  afterEach(() => rig?.app.close());

  describe('Runs, asked for by the hub', () => {
    beforeEach(async () => {
      rig = await runsRig({ runners, env: { RUN_MAX_ATTEMPTS: '2' } });
    });
    const take = () => rig.runs.take('wiki', rig.queue.next('wiki')!);

    it("are queued in their connector's queue, one per connection at a time", async () => {
      const c1 = await rig.connect('wiki');
      const run = (await rig.runs.request(c1, 'manual'))!;
      expect(await rig.row(run.id)).toMatchObject({
        status: 'queued',
        trigger: 'manual',
        jobId: run.id,
      });
      expect(rig.queue.waiting.get('wiki')).toEqual([
        { runId: run.id, connectionId: c1, delayMs: 0 },
      ]);
      expect(await rig.runs.request(c1, 'schedule')).toBeNull();
      expect(rig.queue.waiting.get('wiki')).toHaveLength(1);
    });

    it('are none for a connection that reads nothing now, or of a connector that starts its own', async () => {
      const c1 = await rig.connect('wiki', { status: 'rejected' });
      const o1 = await rig.connect('acs');
      expect(await rig.runs.request(c1, 'schedule')).toBeNull();
      expect(await rig.runs.request(o1, 'manual')).toBeNull();
    });

    it('wait for when the source told the last run to come back', async () => {
      const c1 = await rig.connect('wiki');
      const first = (await rig.runs.request(c1, 'schedule'))!;
      await rig.db.run.update({
        where: { id: first.id },
        data: {
          status: 'failed',
          finishedAt: new Date(),
          retryAfter: new Date(Date.now() + 60_000),
        },
      });
      await rig.runs.request(c1, 'schedule');
      const delay = rig.queue.waiting.get('wiki')![1].delayMs;
      expect(delay).toBeGreaterThan(55_000);
      expect(delay).toBeLessThanOrEqual(60_000);
    });

    it('cancel a run whose connection reads nothing since', async () => {
      const c1 = await rig.connect('wiki');
      const run = (await rig.runs.request(c1, 'schedule'))!;
      rig.ports.connections.get(c1)!.status = 'rejected';
      expect(await take()).toBeNull();
      expect((await rig.row(run.id)).status).toBe('cancelled');
      expect(rig.metrics.ended_).toEqual([['wiki', 'cancelled']]);
    });

    it('never take one run twice: a save over a run that moved on is refused', async () => {
      const c1 = await rig.connect('wiki');
      const { id } = (await rig.runs.request(c1, 'schedule'))!;
      const repository = rig.module.get(RunRepository);
      for (const attempt of [1, 2]) {
        const [one, other] = [
          (await repository.find(id))!,
          (await repository.find(id))!,
        ];
        const was = one.snapshot;
        one.take(new Date(), 2);
        other.take(new Date(), 2);
        expect(await repository.save(one, was)).toBe(true);
        expect(await repository.save(other, was)).toBe(false);
        expect(await rig.row(id)).toMatchObject({ status: 'running', attempt });
      }
    });

    it('are taken again when their worker is gone, and failed once taken as often as they may be', async () => {
      const c1 = await rig.connect('wiki');
      const run = (await rig.runs.request(c1, 'schedule'))!;
      const job = { runId: run.id, connectionId: c1 };
      expect(await rig.runs.take('wiki', job)).not.toBeNull();
      // one a worker let go of waits; one whose worker died is still running
      await rig.runs.lost(run.id);
      expect((await rig.row(run.id)).status).toBe('queued');
      expect(await rig.runs.take('wiki', job)).not.toBeNull();
      expect(await rig.row(run.id)).toMatchObject({
        status: 'running',
        attempt: 2,
      });
      expect(await rig.runs.take('wiki', job)).toBeNull();
      expect((await rig.row(run.id)).status).toBe('failed');
      expect(rig.metrics.ended_).toEqual([['wiki', 'failed']]);
    });

    describe('recovered', () => {
      beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
      afterEach(() => void vi.useRealTimers());
      const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

      it('are queued again, once, when their job stays gone for as long as a lock lasts', async () => {
        const c1 = await rig.connect('wiki');
        const run = (await rig.runs.request(c1, 'schedule'))!;
        await take();
        rig.queue.lose(run.id);
        await rig.runs.recover();
        later(LOCK_MS - 1);
        await rig.runs.recover();
        expect((await rig.row(run.id)).status).toBe('running');
        expect(rig.queue.waiting.get('wiki')).toEqual([]);

        later(1);
        await rig.runs.recover();
        await rig.runs.recover();
        expect((await rig.row(run.id)).status).toBe('queued');
        expect(rig.queue.waiting.get('wiki')!.map((j) => j.runId)).toEqual([
          run.id,
        ]);
      });

      it('are left alone while their job is there, however long they go, and when it came back', async () => {
        const c1 = await rig.connect('wiki');
        const run = (await rig.runs.request(c1, 'schedule'))!;
        const [job] = rig.queue.waiting.get('wiki')!;
        // its row is seen before its job is queued
        rig.queue.lose(run.id);
        await rig.runs.recover();
        await rig.queue.add('wiki', job, 60_000);
        later(LOCK_MS);
        await rig.runs.recover();
        expect(rig.queue.waiting.get('wiki')).toMatchObject([
          { runId: run.id, delayMs: 60_000 },
        ]);

        await take();
        for (let i = 0; i < 3; i++) {
          later(60 * 60_000);
          await rig.runs.recover();
        }
        expect((await rig.row(run.id)).status).toBe('running');
      });

      it('start over once queued again, and still wait for when the source told them to come back', async () => {
        const c1 = await rig.connect('wiki');
        const last = (await rig.runs.request(c1, 'schedule'))!;
        await rig.db.run.update({
          where: { id: last.id },
          data: {
            status: 'failed',
            finishedAt: new Date(),
            retryAfter: new Date(Date.now() + 60 * 60_000),
          },
        });
        const run = (await rig.runs.request(c1, 'schedule'))!;
        rig.queue.waiting.clear();
        await rig.runs.recover();
        later(LOCK_MS);
        await rig.runs.recover();
        const [job] = rig.queue.waiting.get('wiki')!;
        expect(job.runId).toBe(run.id);
        expect(job.delayMs).toBeGreaterThan(59 * 60_000);

        rig.queue.waiting.clear();
        await rig.runs.recover();
        expect(rig.queue.waiting.get('wiki')).toBeUndefined();
      });

      it("don't wait for one that can't be recovered", async () => {
        const broken = await rig.connect('wiki');
        const c1 = await rig.connect('wiki');
        await rig.runs.request(broken, 'schedule');
        const run = (await rig.runs.request(c1, 'schedule'))!;
        rig.queue.waiting.clear();
        const connection = rig.ports.connection.bind(rig.ports);
        rig.ports.connection = async (id) => {
          if (id === broken) throw new Error('its secrets do not open');
          return connection(id);
        };
        await rig.runs.recover();
        later(LOCK_MS);
        await rig.runs.recover();
        expect(rig.queue.waiting.get('wiki')!.map((j) => j.runId)).toEqual([
          run.id,
        ]);
      });

      it('fail when their connector runs elsewhere', async () => {
        const o1 = await rig.connect('acs');
        const external = Run.queue(o1, 'schedule', new Date());
        await rig.module.get(RunRepository).add(external);
        await rig.runs.recover();
        expect((await rig.row(external.id)).status).toBe('failed');
      });
    });
  });

  describe('Runs, opened by a connector', () => {
    beforeEach(async () => {
      rig = await runsRig({ runners });
    });

    it('open a run in the same table, going at once, its lease held apart', async () => {
      const o1 = await rig.connect('acs');
      const grant = await rig.runs.open('acs', o1);
      expect(await rig.row(grant.runId)).toMatchObject({
        connectionId: o1,
        trigger: 'connector',
        status: 'running',
        jobId: null,
        tokenHash: hashOfToken(grant.token),
      });
      expect(await rig.leases.held(grant.runId)).toBe(true);
      await expect(rig.runs.open('acs', o1)).rejects.toThrow(RunActiveError);
    });

    it("refuse another connector's connection, and one that reads nothing now", async () => {
      const c1 = await rig.connect('wiki');
      const o1 = await rig.connect('acs', { status: 'disabled' });
      await expect(rig.runs.open('acs', c1)).rejects.toThrow(
        NoRunnableConnectionError,
      );
      await expect(rig.runs.open('acs', o1)).rejects.toThrow(
        ConnectionInactiveError,
      );
    });

    it('fail once their lease ran out, and a run that calls the hub keeps going', async () => {
      const o1 = await rig.connect('acs');
      const o2 = await rig.connect('acs');
      const silent = await rig.runs.open('acs', o1);
      const calling = await rig.runs.open('acs', o2);
      for (let i = 0; i < 4; i++) {
        rig.leases.advance(rig.leases.leaseMs / 2 - 1);
        await rig.leases.renew(calling.runId);
        await rig.runs.reapOpened();
      }
      expect(await rig.row(silent.runId)).toMatchObject({
        status: 'failed',
        failMessage: 'it called the hub for none of its lease',
      });
      expect((await rig.row(calling.runId)).status).toBe('running');
      await expect(rig.runs.open('acs', o1)).resolves.toBeTruthy();
    });
  });

  describe('RunSessions', () => {
    beforeEach(async () => {
      rig = await runsRig({ runners });
    });

    it("give a token's run as its connection, and refuse one of no run or whose lease ran out", async () => {
      const c1 = await rig.connect('acs');
      const grant = await rig.runs.open('acs', c1);
      expect((await rig.sessions.open(grant.token)).ctx).toEqual({
        runId: grant.runId,
        connectionId: c1,
        space: 'acs',
        trusted: true,
        topType: 'course',
      });
      await expect(rig.sessions.open('rt_' + 'a'.repeat(43))).rejects.toThrow(
        RunLostError,
      );
      rig.leases.advance(rig.leases.leaseMs);
      await expect(rig.sessions.open(grant.token)).rejects.toThrow(
        'its lease ran out',
      );
    });

    it('finish a run as its Finish says, its token good no longer, failed if it failed its whole connection', async () => {
      const c1 = await rig.connect('acs');
      const grant = await rig.runs.open('acs', c1);
      await rig.sessions.finish(await rig.sessions.open(grant.token), {
        state: { cursor: 2 },
        partial: true,
      });
      expect(await rig.row(grant.runId)).toMatchObject({
        status: 'partial',
        tokenHash: null,
      });
      expect(await rig.leases.held(grant.runId)).toBe(false);
      await expect(rig.sessions.open(grant.token)).rejects.toThrow(
        RunLostError,
      );

      const failing = await rig.runs.open('acs', c1);
      await rig.db.run.update({
        where: { id: failing.runId },
        data: { failCode: 'auth', failScope: null },
      });
      await rig.sessions.finish(await rig.sessions.open(failing.token), {
        state: null,
      });
      expect((await rig.row(failing.runId)).status).toBe('failed');
    });

    it("refuse a Finish whose run began with a state the connection doesn't have", async () => {
      const c1 = await rig.connect('acs', { state: { cursor: 1 } });
      const grant = await rig.runs.open('acs', c1);
      const session = await rig.sessions.open(grant.token);
      await expect(
        rig.sessions.finish(session, {
          state: {},
          expectedState: stableHash({ cursor: 0 }),
        }),
      ).rejects.toThrow("its connection's state moved on");
      expect(rig.writer.calls).toEqual([]);
    });
  });

  describe('UserRuns', () => {
    const user = () => rig.connect('uploads', { trusted: false, state: {} });

    it('write as a run of the connection, in its space, and finish it, or fail it when the write throws', async () => {
      rig = await runsRig({ runners });
      const u1 = await user();
      const ctx = await rig.users.run(u1, async (ctx) => ctx);
      expect(ctx).toMatchObject({ connectionId: u1, space: `p:${u1}` });
      expect(await rig.row(ctx.runId)).toMatchObject({
        trigger: 'user',
        status: 'succeeded',
        tokenHash: null,
      });
      expect(rig.writer.calls.map((c) => c.args)).toEqual([[{ state: {} }]]);

      let runId = '';
      await expect(
        rig.users.run(u1, async (ctx) => {
          runId = ctx.runId;
          throw new Error('over the quota');
        }),
      ).rejects.toThrow('over the quota');
      expect(await rig.row(runId)).toMatchObject({
        status: 'failed',
        failMessage: 'over the quota',
      });
      expect(await rig.leases.held(runId)).toBe(false);
    });

    it('refuse a connection that is gone, or reads nothing now', async () => {
      rig = await runsRig({ runners });
      const write = vi.fn();
      await expect(rig.users.run(randomUUID(), write)).rejects.toThrow(
        NoRunnableConnectionError,
      );
      const off = await rig.connect('uploads', { status: 'disabled' });
      await expect(rig.users.run(off, write)).rejects.toThrow(
        ConnectionInactiveError,
      );
      expect(write).not.toHaveBeenCalled();
      expect(await rig.db.run.count({ where: { connectionId: off } })).toBe(0);
    });

    it('wait for the run going on the connection to end, and refuse one that outlasts the wait', async () => {
      rig = await runsRig({ runners });
      const u1 = await user();
      let release!: () => void;
      const first = rig.users.run(
        u1,
        () => new Promise<void>((done) => (release = done)),
      );
      await vi.waitFor(() => expect(release).toBeDefined());
      const second = rig.users.run(u1, async (ctx) => ctx.runId);
      setTimeout(() => release(), 100);
      await first;
      expect((await rig.row(await second)).status).toBe('succeeded');

      await rig.app.close();
      rig = await runsRig({ runners, env: { RUN_USER_WAIT_SECONDS: '0' } });
      const u2 = await user();
      const going = rig.users.run(
        u2,
        () => new Promise<void>((done) => (release = done)),
      );
      await vi.waitFor(() =>
        expect(rig.db.run.count({ where: { connectionId: u2 } })).resolves.toBe(
          1,
        ),
      );
      await expect(rig.users.run(u2, async () => undefined)).rejects.toThrow(
        RunActiveError,
      );
      release();
      await going;
    });
  });

  describe('the Executor', () => {
    // a built-in connector 'wiki' doing what `sync` says, and a job of c1
    async function executing(sync: (run: RunContext) => Promise<void>) {
      rig = await runsRig({
        runners,
        builtin: { wiki: { configure: async () => ({ error: 'no' }), sync } },
      });
      const c1 = await rig.connect('wiki', { state: { page: 1 } });
      const run = (await rig.runs.request(c1, 'manual'))!;
      return { runId: run.id, connectionId: c1 };
    }

    it("runs a built-in connector in process, writing as the run's connection, till its Finish", async () => {
      const job = await executing(async (run) => {
        expect(run.connection.state).toEqual({ page: 1 });
        await run.upsert({ key: 'wiki/course', type: 'course' });
        run.state = { page: 2 };
      });
      await rig.executor.execute('wiki', job, never);
      expect(rig.writer.calls.map((c) => c.name)).toEqual(['upsert', 'finish']);
      expect(rig.writer.calls[1].args[0]).toMatchObject({
        state: { page: 2 },
        partial: false,
      });
      expect(await rig.row(job.runId)).toMatchObject({
        status: 'succeeded',
        attempt: 1,
      });
    });

    it("gives the connector the writer's refusals as the hub's", async () => {
      let refused: unknown;
      const job = await executing(async (run) => {
        try {
          await run.upsert({ key: 'k', parent: 'p', type: 'page' });
          await run.flush();
        } catch (error) {
          refused = error;
        }
      });
      rig.writer.upsert = async () => {
        throw new UnknownParentError('k', 'p');
      };
      await rig.executor.execute('wiki', job, never);
      expect((refused as HubRefusedError).reason).toBe('UNKNOWN_PARENT');
    });

    it('fails a run that broke before its Finish, and lets go of one the hub stops as it was', async () => {
      const job = await executing(async (run) => {
        await run.finish();
      });
      rig.writer.finish = async () => {
        throw new Error('the database is away');
      };
      await expect(rig.executor.execute('wiki', job, never)).rejects.toThrow(
        'the database is away',
      );
      expect(await rig.row(job.runId)).toMatchObject({
        status: 'failed',
        failMessage: 'the database is away',
      });

      await rig.app.close();
      const stop = new AbortController();
      const stopped = await executing(async (run) => {
        setTimeout(() => stop.abort('shutdown'), 1);
        await once(run.signal, 'abort');
        run.signal.throwIfAborted();
      });
      await expect(
        rig.executor.execute('wiki', stopped, stop.signal),
      ).rejects.toBe('shutdown');
      expect((await rig.row(stopped.runId)).status).toBe('running');
    });
  });

  describe("a built-in connector's run, over the writer", () => {
    // a run of a connection of 'wiki', as the Executor makes one
    async function inProcess(more: { trusted?: boolean } = {}) {
      rig = await runsRig({ runners, realWriter: true });
      const id = await rig.connect('wiki', { ...more, state: { at: 1 } });
      const run = (await rig.runs.request(id, 'manual'))!;
      const taken = (await rig.runs.take('wiki', {
        runId: run.id,
        connectionId: id,
      }))!;
      const port = new InProcessRunPort(
        rig.module.get(RunWriter),
        rig.sessions,
        { ctx: taken.ctx, connectorId: 'wiki' },
      );
      const context = new RunContext(
        { id, kind: 'site', settings: {}, secrets: {}, state: { at: 1 } },
        port,
        never,
      );
      return { id, run: context };
    }

    it("writes as any connector's run: the hub's rules, over the writer", async () => {
      const { id, run } = await inProcess();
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
      expect(
        (
          await rig.db.link.findMany({
            where: { connectionId: id },
            select: { item: { select: { key: true } } },
          })
        )
          .map((l) => l.item.key)
          .sort(),
      ).toEqual(['c1', 'f1']);
      expect([...rig.blobs.stored.keys()]).toEqual([sha256('pdf')]);
      expect(
        (await rig.db.connection.findUniqueOrThrow({ where: { id } })).state,
      ).toEqual({ at: 2 });
    });

    it("refuses with the contract's reasons, as HubRefusedError", async () => {
      const { run } = await inProcess({ trusted: false });
      await run.upsert({ key: 'x', parent: 'nope', type: 'file' });
      const orphan = await run.flush().catch((e) => e);
      expect(orphan).toBeInstanceOf(HubRefusedError);
      expect(orphan.reason).toBe('UNKNOWN_PARENT');
    });

    it("refuses the Finish of a run whose connection's state moved on, as RUN_LOST", async () => {
      const { id, run } = await inProcess();
      // another run saved its state while this one was going
      rig.ports.connections.get(id)!.state = { at: 5 };
      run.state = { at: 2 };
      expect(await run.finish().catch((e) => e.reason)).toBe('RUN_LOST');
    });
  });

  it("shows a user the runs of the connections they read through, and of no other's", async () => {
    rig = await runsRig({ runners });
    const mine = await rig.connect('wiki');
    const other = await rig.connect('wiki');
    await rig.runs.request(mine, 'manual');
    rig.ports.readers = { ana: [mine] };
    expect(await rig.views.ofConnection('ana', mine, 10)).toEqual([
      expect.objectContaining({ connectionId: mine, status: 'queued' }),
    ]);
    await expect(rig.views.ofConnection('ana', other, 10)).rejects.toThrow(
      NoRunnableConnectionError,
    );
  });
});
