import {
  NoSuchConnectionError,
  PerUserConnectorError,
  UnreadableSecretsError,
} from '../domain/errors.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import { builtin, done, perUser, setup } from './connections.fakes.js';

const SITE = 'https://canvas.example.edu';

// ana's own Canvas connection with a token, and a wiki of group ftn's and
// one of everyone's, which the seed made
async function world() {
  const t = setup([builtin('canvas')], {
    answer: (r) =>
      r.kind === 'token'
        ? done({ settings: { site: SITE }, secrets: { token: 't' } })
        : done({ label: JSON.parse(r.answersJson).label }),
    members: { ana: ['ftn'], bob: ['ftn'] },
  });
  const own = await t.configure.asUser('ana', 'canvas', 'token', {});
  const wiki = (
    await t.configure.seed('ftn', 'canvas', 'wiki', { label: 'ftn' })
  ).connection;
  const everyone = (
    await t.configure.seed('all', 'canvas', 'wiki', { label: 'all' })
  ).connection;
  t.events.published.length = 0;
  return { t, own, wiki, everyone };
}

describe('Connections', () => {
  it("are read through by their owner and their groups' members", async () => {
    const { t, own, wiki, everyone } = await world();
    const ids = async (user: string) =>
      (await t.owned.accessible(user)).map(({ id }) => id);
    expect(await ids('ana')).toEqual([own.id, wiki.id, everyone.id]);
    expect(await ids('bob')).toEqual([wiki.id, everyone.id]);
    expect(await ids('eve')).toEqual([everyone.id]);
  });

  it("are removed, synced and configured again by their owner alone, a group's by no user", async () => {
    const { t, own, wiki } = await world();
    const asked = t.transport.requests.length;
    for (const [actor, id] of [
      ['bob', own.id],
      ['ana', wiki.id],
    ]) {
      await expect(t.owned.remove(actor, id)).rejects.toThrow(
        NoSuchConnectionError,
      );
      await expect(t.owned.requestRun(actor, id)).rejects.toThrow(
        NoSuchConnectionError,
      );
      await expect(t.configure.again(actor, id, {})).rejects.toThrow(
        NoSuchConnectionError,
      );
    }
    expect(t.transport.requests).toHaveLength(asked);
    await t.owned.requestRun('ana', own.id);
    await t.owned.remove('ana', own.id);
    expect(t.connections.rows.has(own.id)).toBe(false);
    expect(t.events.published).toEqual([
      new RunRequestedEvent(own.id, 'manual'),
      new ConnectionRemovedEvent(own.id, 'canvas'),
    ]);
  });

  it("of a perUser connector aren't read now by hand, and say so", async () => {
    const t = setup([builtin('canvas'), perUser('drop')], {
      answer: () => done({}),
    });
    const own = await t.own.ensure('ana', 'drop');
    const canvas = await t.configure.asUser('ana', 'canvas', 'token', {});
    t.events.published.length = 0;
    await expect(t.owned.requestRun('ana', own.id)).rejects.toThrow(
      PerUserConnectorError,
    );
    expect(t.events.published).toEqual([]);
    expect(
      (await t.owned.viewsOf('ana')).map(({ id, perUser }) => [id, perUser]),
    ).toEqual([
      [own.id, true],
      [canvas.id, false],
    ]);
  });

  it('of a deleted user go with them', async () => {
    const { t, own, wiki } = await world();
    await t.owned.removeAllOf('ana');
    expect([...t.connections.rows.keys()]).not.toContain(own.id);
    expect(t.connections.rows.has(wiki.id)).toBe(true);
    expect(t.events.published).toEqual([
      new ConnectionRemovedEvent(own.id, 'canvas'),
    ]);
  });

  it('give a run their secrets while their settings are the sealed ones', async () => {
    const { t, own } = await world();
    expect(await t.owned.withSecrets(own.id)).toMatchObject({
      secrets: { token: 't' },
    });
    // the settings changed in the database, by someone without the keys
    const row = t.connections.rows.get(own.id)!;
    row.state = { ...row.state, settings: { site: 'https://evil.example' } };
    await expect(t.owned.withSecrets(own.id)).rejects.toThrow(
      UnreadableSecretsError,
    );
  });

  it('are read through no more once the source refuses their credential', async () => {
    const { t, own } = await world();
    await t.owned.reject(own.id);
    const [connection] = await t.owned.accessible('ana');
    expect(connection.snapshot).toMatchObject({ status: 'rejected', epoch: 1 });
    expect(connection.readableAt(new Date())).toBe(false);
    await expect(t.owned.reject('none')).rejects.toThrow(NoSuchConnectionError);
  });
});
