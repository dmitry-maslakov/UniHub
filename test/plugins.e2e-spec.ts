import { Outbox, OutboxDeadLetters } from '@nestjs/outbox';
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { SitePace } from '@app/plugin-sdk';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { CONTENT_REFERENCED } from '../src/catalog/contracts.js';
import { PluginCatalog } from '../src/plugins/contracts.js';
import { PluginsOutboxTransport } from '../src/processing/contracts.js';
import { PLUGINS_QUEUE } from '../src/processing/infrastructure/plugins.queue.js';
import { bootApp } from './app.js';
import { FakePluginsModule } from './fake-plugins.js';

// The plugins' wiring: messages to their queue, and the plugins found.
// Connectors are runs' (runs.e2e-spec.ts); what a run sends goes through
// processing's own specs.
describe('plugins', { timeout: 20_000 }, () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
  });

  afterAll(() => app.close());

  it("doesn't queue a message twice when the relay publishes it again", async () => {
    const transport = app.get(PluginsOutboxTransport, { strict: false });
    const message = {
      id: 'same-message',
      topic: CONTENT_REFERENCED,
      payload: { hash: 'replay-test' },
    };

    await transport.publish(message as never);
    await transport.publish(message as never);

    const jobs = (await app.get<Queue>(getQueueToken(PLUGINS_QUEUE)).getJobs())
      .filter((job) => job.id?.startsWith('same-message__'))
      .map((job) => job.name);
    expect(jobs.sort()).toEqual(['fake-feed', 'flaky-feed']);
  });

  it('dead-letters a topic nothing maps at once, a bug rather than an outage', async () => {
    const topic = 'catalog.nobody-maps-this';
    const outbox = app.get(Outbox);
    const message = await app
      .get(PrismaService)
      .$transaction(async (tx) => outbox.add(tx, { topic, payload: {} }));
    outbox.notify();

    await vi.waitFor(
      async () => {
        const letters = await app.get(OutboxDeadLetters).list({ topic });
        expect(letters.find((l) => l.id === message.id)).toMatchObject({
          reason: 'rejected',
          attempts: 1,
        });
      },
      { timeout: 10_000, interval: 200 },
    );
  });

  it('finds the plugins by their decorators', () => {
    const catalog = app.get(PluginCatalog);
    expect(
      catalog
        .processorsFor({ name: 'slides.PDF', mime: null })
        .map(({ processor, matched }) => [processor.spec.name, matched]),
    ).toEqual([['fake-pdf', '.pdf']]);
  });

  // the rule is the sdk's (site-pace.spec.ts); its Redis script keeps it
  // for every process
  it('gives plugins one pace per site, kept in Redis for every run', async () => {
    const pace = app.get(SitePace);
    const host = `pace-${Date.now()}.example.edu`;

    expect(await pace.take(host, 60_000)).toBe(0);
    const second = await pace.take(host, 60_000);
    expect(second).toBeGreaterThan(59_000);
    expect(second).toBeLessThanOrEqual(60_000);
    await pace.ended(host, 200_000);
    expect(await pace.take(host, 60_000)).toBeGreaterThan(199_000);
    expect(await pace.take(`other-${host}`, 60_000)).toBe(0);

    // the end of a request never brings the next turn sooner
    const slow = `slow-${host}`;
    await pace.take(slow, 60_000);
    await pace.ended(slow, 1_000);
    expect(await pace.take(slow, 1_000)).toBeGreaterThan(59_000);
  });
});
