import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { AddressInfo } from 'node:net';
import { ConnectorKeys } from '../src/connections/application/keys.js';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { RUN_SCHEDULES_QUEUE } from '../src/runs/infrastructure/bullmq/run-schedules.js';
import { RunScheduler } from '../src/runs/application/scheduler.js';
import { bootApp } from './app.js';
import { FakeConnector, FakePluginsModule } from './fake-plugins.js';
import { connectionOf, runsOf } from './runs.js';
import { sha256 } from './sha256.js';

// The wiring of runs on Postgres and Redis: the rules are the use cases'
// unit specs'.
describe('runs', { timeout: 20_000 }, () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
  });

  afterAll(() => app.close());

  const syncNow = (connectionId: string) =>
    app.get(EventBus).publish(new RunRequestedEvent(connectionId, 'manual'));

  it("runs a built-in connector in process when asked, its run's progress counted", async () => {
    const id = await connectionOf(app);
    syncNow(id);

    await vi.waitFor(
      async () =>
        expect(await runsOf(app, id)).toEqual([
          expect.objectContaining({
            trigger: 'manual',
            status: 'succeeded',
            attempt: 1,
            upserts: 3,
            blobs: expect.any(Number),
          }),
        ]),
      { timeout: 10_000, interval: 200 },
    );
    const connection = await app
      .get(PrismaService)
      .connection.findUniqueOrThrow({ where: { id } });
    expect(connection.state).toEqual({
      runs: app.get(FakeConnector).runs,
    });
  });

  it('schedules a connection the hub runs, at its own offset', async () => {
    const id = await connectionOf(app);
    await app.get(RunScheduler).follow(id);
    const queue = app.get<Queue>(getQueueToken(RUN_SCHEDULES_QUEUE));
    expect(
      (await queue.getJobSchedulers()).find((s) => s.key === id),
    ).toMatchObject({ every: 60 * 60_000 });
    // one of a connection gone goes, when followed or reconciled at start
    const scheduler = app.get(RunScheduler);
    const keys = async () => (await queue.getJobSchedulers()).map((s) => s.key);
    const [gone1, gone2] = [randomUUID(), randomUUID()];
    for (const gone of [gone1, gone2])
      await queue.upsertJobScheduler(
        gone,
        { every: 60 * 60_000, offset: 60_000 },
        { name: 'tick', data: { connectionId: gone } },
      );
    await scheduler.follow(gone1);
    expect(await keys()).not.toContain(gone1);
    await scheduler.reconcile();
    expect(await keys()).toContain(id);
    expect(await keys()).not.toContain(gone2);
  });

  it('serves a connector outside the cluster by Connect over HTTP, its blob by PUT', async () => {
    const connector = `http-${Date.now()}`;
    const id = await connectionOf(app, {
      transport: 'grpc',
      manifest: {
        connector,
        title: 'Over HTTP',
        kinds: [{ id: 'site', title: 'A site' }],
        initiator: 'RUN_INITIATOR_CONNECTOR',
        delivery: 'DELIVERY_PULL',
        topType: 'course',
      },
    });
    const { key } = await app.get(ConnectorKeys).issue(connector);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/connector/v2`;
    const call = (method: string, bearer: string | null, body: object) =>
      fetch(`${base}/unihub.connector.v2.Hub/${method}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(bearer && { authorization: `Bearer ${bearer}` }),
        },
        body: JSON.stringify(body),
      });

    const refused = await call('OpenRun', null, { connectionId: id });
    expect(refused.status).toBe(401);
    expect(await refused.json()).toMatchObject({ code: 'unauthenticated' });

    const opened = await call('OpenRun', key, { connectionId: id });
    expect(opened.status).toBe(200);
    const { token } = (await opened.json()) as { token: string };
    const bytes = 'the bytes of a file';
    const upserted = await call('Upsert', token, {
      items: [
        { key: 'c', type: 'course', title: 'A course' },
        { key: 'f', parent: 'c', type: 'file', contentId: 'f@1' },
      ],
    });
    expect(await upserted.json()).toEqual({ accepted: 2 });
    const put = await fetch(`${base}/blobs/${encodeURIComponent('f@1')}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/octet-stream',
      },
      body: bytes,
    });
    expect(await put.text()).toBe(sha256(bytes));
    expect((await call('Finish', token, { stateJson: '{}' })).status).toBe(200);

    expect((await runsOf(app, id))[0]).toMatchObject({ status: 'succeeded' });
    const link = await app.get(PrismaService).link.findFirstOrThrow({
      where: { connectionId: id, item: { key: 'f' } },
      select: { contentRef: { select: { hash: true } } },
    });
    expect(link.contentRef?.hash).toBe(sha256(bytes));
  });
});
