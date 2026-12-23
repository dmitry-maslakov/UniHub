import { CONTENT_REFERENCED, type Message } from '@app/plugin-sdk';
import { PluginName } from '@app/kernel';
import { sha256 } from '../../../test/sha256.js';
import { aggregator, catalogOf } from '../../../test/discovered-plugins.js';
import { DeliverMessage } from './deliver-message.js';

const message: Message = {
  topic: CONTENT_REFERENCED,
  payload: { hash: sha256('x') },
};

const job = (name: string) => ({
  kind: 'handle' as const,
  messageId: 'm1',
  aggregator: PluginName.parse(name),
  message,
});

describe('DeliverMessage', () => {
  const handle = vi.fn(async () => {});
  const deliver = new DeliverMessage(
    catalogOf({
      aggregators: [aggregator('feed', [CONTENT_REFERENCED], { handle })],
    }),
  );

  it('hands the message to its aggregator', async () => {
    await deliver.run(job('feed'));
    expect(handle).toHaveBeenCalledWith(message);
  });

  it('hands it to nobody once the aggregator is turned off', async () => {
    handle.mockClear();
    await deliver.run(job('gone'));
    expect(handle).not.toHaveBeenCalled();
  });
});
