import { Injectable } from '@nestjs/common';
import {
  NonRetryableMessageError,
  OutboxTransport,
  type OutboxMessage,
} from '@nestjs/outbox';
import { CONTENT_UNREFERENCED } from '@app/plugin-sdk';
import { Dispatch } from '../application/dispatch.js';
import { IndexMessages } from '../application/index-messages.js';
import { PluginJobQueue } from '../application/ports.js';
import { ReleaseContent } from '../application/release-content.js';
import { toSdkMessage } from '../application/to-sdk-message.js';

// Publishes an outbox message as the plugin jobs it makes, and the search
// index's job; for bytes catalog let go of, first the last look and the
// bytes' end (ReleaseContent), and nothing sent where one still refers to
// them. Their ids come from the work, so a message the relay
// publishes again, after a publish that failed partway too, queues only
// what's missing.
@Injectable()
export class PluginsOutboxTransport extends OutboxTransport {
  constructor(
    private readonly dispatch: Dispatch,
    private readonly queue: PluginJobQueue,
    private readonly index: IndexMessages,
    private readonly release: ReleaseContent,
  ) {
    super();
  }

  async publish({ id, topic, payload }: OutboxMessage) {
    const message = toSdkMessage(topic, payload);
    // a topic nobody maps is a bug, not an outage: dead-lettered (and logged)
    // at once instead of retried
    if (!message)
      throw new NonRetryableMessageError(`no plugin message for ${topic}`);
    if (
      message.topic === CONTENT_UNREFERENCED &&
      !(await this.release.run(message.payload.hash))
    )
      return;
    await this.queue.enqueue(await this.dispatch.jobsFor(id, message));
    await this.index.publish(id, message);
  }
}
