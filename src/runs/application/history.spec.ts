import { NoRunnableConnectionError } from '../domain/errors.js';
import { RunViews } from './history.js';
import { RunHistory, type RunView } from './ports.js';
import { FakeConnections } from './runs.fakes.js';

const view = (connectionId: string) =>
  ({ id: `r-${connectionId}`, connectionId }) as RunView;

class History extends RunHistory {
  async ofConnection(connectionId: string) {
    return [view(connectionId)];
  }

  async recent() {
    return [view('a'), view('b')];
  }
}

describe('RunViews', () => {
  it('show a user the runs of the connections they read through, and of no other', async () => {
    const ports = new FakeConnections();
    ports.readers = { ana: ['mine', 'group'] };
    const views = new RunViews(new History(), ports);

    expect(await views.ofConnection('ana', 'group', 10)).toEqual([
      view('group'),
    ]);
    await expect(views.ofConnection('ana', 'other', 10)).rejects.toThrow(
      NoRunnableConnectionError,
    );
    await expect(views.ofConnection('bo', 'mine', 10)).rejects.toThrow(
      NoRunnableConnectionError,
    );
  });
});
