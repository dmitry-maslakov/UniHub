import {
  NoSuchConnectionError,
  PerUserConnectorError,
  UnreadableSecretsError,
} from '../domain/errors.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import {
  builtin,
  done,
  perUser,
  personal,
  setup,
} from './connections.fakes.js';

const SITE = 'https://canvas.example.edu';

// ana's own Canvas connection with a token, and a wiki of group ftn's,
// which an admin (root) made
async function world() {
  const t = setup([builtin('canvas'), personal('mine', 'ana')], {
    answer: () => done({ settings: { site: SITE }, secrets: { token: 't' } }),
    admins: ['root'],
    members: { ana: ['ftn'], bob: ['ftn'] },
  });
  const own = (
    await t.configure.asUser('ana', 'canvas', 'token', { answers: {} })
  ).connection!;
  const wiki = (
    await t.configure.forGroup('root', 'ftn', 'canvas', 'wiki', { answers: {} })
  ).connection!;
  const everyone = (
    await t.configure.forGroup('root', 'all', 'canvas', 'wiki', { answers: {} })
  ).connection!;
  t.events.published.length = 0;
  return { t, own, wiki, everyone };
}

describe('Connections', () => {
  it("are read through by their owner and their groups' members", async () => {
    const { t, own, wiki, everyone } = await world();
    await t.subscribing.subscribe('ana', wiki.id);
    const ids = async (user: string) =>
      (await t.owned.accessible(user)).map(({ connection, subscribed }) => [
        connection.id,
        subscribed,
      ]);
    expect(await ids('ana')).toEqual([
      [own.id, false],
      [wiki.id, true],
      [everyone.id, false],
    ]);
    expect(await ids('bob')).toEqual([
      [wiki.id, false],
      [everyone.id, false],
    ]);
    expect(await ids('eve')).toEqual([[everyone.id, false]]);
  });

  it("are removed by their owner, a group's by an admin, and said so", async () => {
    const { t, own, wiki } = await world();
    for (const [actor, id] of [
      ['bob', own.id],
      ['root', own.id],
      ['ana', wiki.id],
    ])
      await expect(t.owned.remove(actor, id)).rejects.toThrow(
        NoSuchConnectionError,
      );
    await t.owned.remove('ana', own.id);
    await t.owned.remove('root', wiki.id);
    expect(t.connections.rows.has(own.id)).toBe(false);
    expect(t.connections.rows.has(wiki.id)).toBe(false);
    expect(t.events.published).toEqual([
      new ConnectionRemovedEvent(own.id, 'canvas'),
      new ConnectionRemovedEvent(wiki.id, 'canvas'),
    ]);
  });

  it('are synced as the one who may change them asks', async () => {
    const { t, own, wiki } = await world();
    await expect(t.owned.requestRun('bob', own.id)).rejects.toThrow(
      NoSuchConnectionError,
    );
    await expect(t.owned.requestRun('ana', wiki.id)).rejects.toThrow(
      NoSuchConnectionError,
    );
    await t.owned.requestRun('ana', own.id);
    await t.owned.requestRun('root', wiki.id);
    expect(t.events.published).toEqual([
      new RunRequestedEvent(own.id, 'manual'),
      new RunRequestedEvent(wiki.id, 'manual'),
    ]);
  });

  it("of a perUser connector aren't read now by hand, and say so", async () => {
    const t = setup([builtin('canvas'), perUser('drop')], {
      answer: () => done({}),
    });
    const own = await t.own.ensure('ana', 'drop');
    const canvas = (
      await t.configure.asUser('ana', 'canvas', 'token', { answers: {} })
    ).connection!;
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

  it('of a deleted user go with them, their subscriptions and connectors too', async () => {
    const { t, own, wiki } = await world();
    await t.subscribing.subscribe('ana', wiki.id);
    await t.subscribing.subscribe('bob', wiki.id);
    await t.owned.removeAllOf('ana');
    expect([...t.connections.rows.keys()]).not.toContain(own.id);
    expect(t.connections.rows.has(wiki.id)).toBe(true);
    expect([...t.subscriptions.rows]).toEqual(['bob ' + wiki.id]);
    expect(t.connectorRows.rows.has('mine')).toBe(false);
    expect(t.connectorRows.rows.has('canvas')).toBe(true);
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
    const [{ connection }] = await t.owned.accessible('ana');
    expect(connection.snapshot).toMatchObject({ status: 'rejected', epoch: 1 });
    expect(connection.readableAt(new Date())).toBe(false);
    await expect(t.owned.reject('none')).rejects.toThrow(NoSuchConnectionError);
  });
});

describe('Subscriptions', () => {
  it("are to the user's groups' connections alone, and give no access", async () => {
    const { t, own, wiki, everyone } = await world();
    await t.subscribing.subscribe('bob', wiki.id);
    await t.subscribing.subscribe('bob', wiki.id);
    await t.subscribing.subscribe('eve', everyone.id);
    for (const [user, id] of [
      ['eve', wiki.id],
      ['bob', own.id],
      ['ana', 'none'],
    ])
      await expect(t.subscribing.subscribe(user, id)).rejects.toThrow(
        NoSuchConnectionError,
      );
    expect([...t.subscriptions.rows]).toEqual([
      'bob ' + wiki.id,
      'eve ' + everyone.id,
    ]);
    await t.subscribing.unsubscribe('bob', wiki.id);
    await t.subscribing.unsubscribe('bob', wiki.id);
    expect([...t.subscriptions.rows]).toEqual(['eve ' + everyone.id]);
  });
});
