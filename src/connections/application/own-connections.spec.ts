import {
  ConnectionExistsError,
  NoSuchConnectorError,
} from '../domain/errors.js';
import { builtin, done, form, perUser, setup } from './connections.fakes.js';

// what uploads' connector settles: no answers, one account, the user's own
const own = () => done({ label: 'My files', identity: 'own' });

describe('OwnConnections', () => {
  it("makes the user's connection of a perUser connector on first use, then finds it", async () => {
    const t = setup([perUser('uploads')], { answer: own });
    expect(await t.own.of('ana', 'uploads')).toBeNull();

    const made = await t.own.ensure('ana', 'uploads');
    expect(made.snapshot).toMatchObject({
      connectorId: 'uploads',
      owner: { type: 'user', id: 'ana' },
      identity: 'own',
      space: `p:${made.id}`,
    });
    expect((await t.own.ensure('ana', 'uploads')).id).toBe(made.id);
    expect(t.transport.requests).toHaveLength(1);
    // each user's own
    expect((await t.own.ensure('bo', 'uploads')).id).not.toBe(made.id);
  });

  it('makes one connection of two first uses at once', async () => {
    const t = setup([perUser('uploads')], {
      // both are asked before either is saved
      answer: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return own();
      },
    });
    const [a, b] = await Promise.all([
      t.own.ensure('ana', 'uploads'),
      t.own.ensure('ana', 'uploads'),
    ]);
    expect(a.id).toBe(b.id);
    expect(t.connections.rows.size).toBe(1);
  });

  it('finds the one saved first when the database refuses the second', async () => {
    const t = setup([perUser('uploads')], { answer: own });
    const first = await t.own.ensure('ana', 'uploads');
    // as if the check before had seen none yet
    vi.spyOn(t.own, 'of').mockResolvedValueOnce(null);
    vi.spyOn(t.configure, 'perUser').mockRejectedValueOnce(
      new ConnectionExistsError('uploads'),
    );
    expect((await t.own.ensure('ana', 'uploads')).id).toBe(first.id);
  });

  it("refuses a connector that isn't perUser, or asks for a step", async () => {
    const t = setup([builtin('canvas'), perUser('wiki')], {
      answer: () => form('site', []),
    });
    await expect(t.own.ensure('ana', 'canvas')).rejects.toThrow(
      NoSuchConnectorError,
    );
    await expect(t.own.ensure('ana', 'wiki')).rejects.toThrow(
      /could not be asked/,
    );
  });
});
