import { sha256 } from '../../../test/sha256.js';
import { IndexMessages, recordsOf } from './index-messages.js';
import { FakeTextIndexQueue } from './processing.fakes.js';

const hash = sha256('x');

describe('IndexMessages', () => {
  it('takes bytes named for their title, bytes no longer named for their title and tree, a text for its record and its title', () => {
    expect(
      recordsOf({ topic: 'content.referenced', payload: { hash } }),
    ).toEqual([{ kind: 'title', id: hash }]);
    expect(
      recordsOf({ topic: 'content.unreferenced', payload: { hash } }),
    ).toEqual([
      { kind: 'title', id: hash },
      { kind: 'tree', id: hash },
    ]);
    expect(recordsOf({ topic: 'text.referenced', payload: { hash } })).toEqual([
      { kind: 'text', id: hash },
      { kind: 'title', id: hash },
    ]);
  });

  // a change while the record's job runs is a job more, a message the
  // relay publishes again isn't
  it("queues each record's job under the message's id", async () => {
    const queue = new FakeTextIndexQueue();

    await new IndexMessages(queue).publish('m1', {
      topic: 'content.unreferenced',
      payload: { hash },
    });

    expect(queue.records).toEqual([
      { ref: { kind: 'title', id: hash }, change: 'm1' },
      { ref: { kind: 'tree', id: hash }, change: 'm1' },
    ]);
  });

  it('queues nothing with search off', async () => {
    await expect(
      new IndexMessages().publish('m1', {
        topic: 'text.referenced',
        payload: { hash },
      }),
    ).resolves.toBeUndefined();
  });
});
