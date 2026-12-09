import { Outbox, OutboxDeadLetters } from '@nestjs/outbox';
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { ITEM_CHANGED } from '../src/catalog/contracts.js';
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
      topic: ITEM_CHANGED,
      payload: { portal: 'replay-test', itemId: 'x' },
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
});
