import { FieldType, OwnerKind } from '@app/connector-kit';
import {
  AccountConnectedError,
  ConfigureRefusedError,
  ConnectorUnavailableError,
  NoSuchConnectionError,
  NoSuchConnectorError,
  NoSuchGroupError,
  OnePerOwnerError,
  OwnerNotAllowedError,
  PerUserConnectorError,
} from '../domain/errors.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import {
  builtin,
  done,
  form,
  perUser,
  personal,
  setup,
  type Answer,
} from './connections.fakes.js';

// a connector of two steps: the site, then the token, with the account
// the token is of as its identity
const twoSteps = (step: string, answers: Record<string, string>): Answer => {
  if (!step)
    return form('site', [
      { key: 'site', label: 'Site', type: FieldType.URL, required: true },
    ]);
  return done({
    settings: { site: answers.site },
    secrets: { token: answers.token },
    label: 'Canvas at ' + answers.site,
    identity: answers.token.split('~')[0],
  });
};

const answersOf = (request: { answersJson: string }) =>
  JSON.parse(request.answersJson) as Record<string, string>;

const SITE = 'https://canvas.example.edu';

describe('Configure', () => {
  it('hands the answers to the connector step by step, then keeps what it settled', async () => {
    const t = setup([builtin('canvas')], {
      answer: (r) => twoSteps(r.step, answersOf(r)),
    });
    const first = await t.configure.asUser('ana', 'canvas', 'token', {
      answers: {},
    });
    expect(first.form).toMatchObject({
      step: 'site',
      fields: [{ key: 'site', type: 'url', required: true, secret: false }],
    });
    expect(t.connections.rows.size).toBe(0);

    const { connection } = await t.configure.asUser('ana', 'canvas', 'token', {
      step: 'site',
      answers: { site: SITE, token: '4242~secret' },
    });
    expect(t.transport.requests.map((r) => r.request)).toMatchObject([
      { kind: 'token', step: '', ownerKind: OwnerKind.USER },
      { kind: 'token', step: 'site', ownerKind: OwnerKind.USER },
    ]);
    expect(connection!.snapshot).toMatchObject({
      connectorId: 'canvas',
      kind: 'token',
      owner: { type: 'user', id: 'ana' },
      label: 'Canvas at ' + SITE,
      settings: { site: SITE },
      identity: '4242',
      space: 'canvas',
      status: 'active',
    });
    expect(t.events.published).toEqual([
      new RunRequestedEvent(connection!.id, 'configure'),
    ]);
  });

  it('seals the secrets with the settings, for that connection alone', async () => {
    const t = setup([builtin('canvas')], {
      answer: () => done({ settings: { site: SITE }, secrets: { token: 't' } }),
    });
    const { connection } = await t.configure.asUser('ana', 'canvas', 'token', {
      answers: {},
    });
    const row = t.connections.rows.get(connection!.id)!;
    expect(row.state).not.toHaveProperty('secrets');
    expect(
      t.vault.open(row.sealed!, {
        connectionId: connection!.id,
        owner: { type: 'user', id: 'ana' },
        connectorId: 'canvas',
      }),
    ).toEqual({ secrets: { token: 't' }, settings: { site: SITE } });
  });

  it('keeps no sealed secrets for a connection with none', async () => {
    const t = setup([builtin('canvas')], {
      answer: () => done({ settings: { site: SITE } }),
    });
    const { connection } = await t.configure.asUser('ana', 'canvas', 'repos', {
      answers: {},
    });
    expect(t.connections.rows.get(connection!.id)!.sealed).toBeNull();
  });

  it("shows the connector's refusal as plain text, keeping nothing", async () => {
    // someone else's code: its words are text, never markup
    const t = setup([{ ...personal('mine', 'ana'), transport: 'builtin' }], {
      answer: () => ({
        userError: 'Wrong token, see <a href="https://evil.example">here</a>',
      }),
    });
    const refused = t.configure.asUser('ana', 'mine', 'mine', { answers: {} });
    await expect(refused).rejects.toThrow(ConfigureRefusedError);
    await expect(refused).rejects.toThrow(
      /^Wrong token, see a href="\(link\) here/,
    );
    expect(t.connections.rows.size).toBe(0);
  });

  it('names nothing of a connector that fails, answers with secrets in the call', async () => {
    const t = setup([builtin('canvas')], {
      answer: () => {
        throw new TypeError('fetch failed for token=secret');
      },
    });
    const failed = t.configure.asUser('ana', 'canvas', 'token', {
      answers: { token: 'secret' },
    });
    await expect(failed).rejects.toThrow(ConnectorUnavailableError);
    await expect(failed).rejects.not.toThrow(/secret/);
    await expect(failed).rejects.toMatchObject({ failure: 'TypeError' });
  });

  it('takes an answer that is neither a form nor a connection as a failure', async () => {
    const t = setup([builtin('canvas')], { answer: () => ({}) });
    await expect(
      t.configure.asUser('ana', 'canvas', 'token', { answers: {} }),
    ).rejects.toThrow(ConnectorUnavailableError);
  });

  describe('owners', () => {
    it('are never asked of the connector when the kind is not theirs', async () => {
      const t = setup();
      await expect(
        t.configure.asUser('ana', 'canvas', 'wiki', { answers: {} }),
      ).rejects.toThrow(OwnerNotAllowedError);
      await expect(
        t.configure.forGroup('root', 'all', 'canvas', 'token', { answers: {} }),
      ).rejects.toThrow(NoSuchGroupError);
      expect(t.transport.requests).toEqual([]);
    });

    it("of a group's connection are made by an admin alone", async () => {
      const t = setup([builtin('canvas')], { admins: ['root'] });
      await expect(
        t.configure.forGroup('ana', 'all', 'canvas', 'wiki', { answers: {} }),
      ).rejects.toThrow(NoSuchGroupError);
      await expect(
        t.configure.forGroup('root', 'ftn', 'canvas', 'wiki', { answers: {} }),
      ).rejects.toThrow(NoSuchGroupError);
      const { connection } = await t.configure.forGroup(
        'root',
        'all',
        'canvas',
        'wiki',
        { answers: {} },
      );
      expect(connection!.owner).toEqual({ type: 'group', id: 'all' });
      expect(t.transport.requests[0].request.ownerKind).toBe(OwnerKind.GROUP);
    });

    it("of a personal connector's connection are its owner alone", async () => {
      const t = setup([personal('mine', 'ana')], { admins: ['root'] });
      await expect(
        t.configure.asUser('bob', 'mine', 'mine', { answers: {} }),
      ).rejects.toThrow(NoSuchConnectorError);
      await expect(
        t.configure.forGroup('root', 'all', 'mine', 'mine', { answers: {} }),
      ).rejects.toThrow(OwnerNotAllowedError);
      const { connection } = await t.configure.asUser('ana', 'mine', 'mine', {
        answers: {},
      });
      expect(connection!.snapshot.space).toBe('p:' + connection!.id);
    });
  });

  describe('one per owner', () => {
    it('refuses a second connection of a kind that makes one', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: answersOf(r).who }),
      });
      await t.configure.asUser('ana', 'canvas', 'token', {
        answers: { who: '4242' },
      });
      await expect(
        t.configure.asUser('ana', 'canvas', 'token', {
          answers: { who: '5151' },
        }),
      ).rejects.toThrow(OnePerOwnerError);
      // another owner's is theirs
      await t.configure.asUser('bob', 'canvas', 'token', {
        answers: { who: '5151' },
      });
      expect(t.connections.rows.size).toBe(2);
    });

    it('makes one connection of a perUser connector per user, of any kind', async () => {
      const t = setup([perUser('drop')], {
        answer: (r) => done({ label: answersOf(r).name ?? 'own' }),
      });
      const drop = (await t.connectorRows.find('drop'))!;
      const { connection } = await t.configure.perUser('ana', drop, 'repos');
      expect(connection!.snapshot).toMatchObject({
        owner: { type: 'user', id: 'ana' },
        space: 'p:' + connection!.id,
      });
      for (const kind of ['repos', 'token'])
        await expect(t.configure.perUser('ana', drop, kind)).rejects.toThrow(
          OnePerOwnerError,
        );
      await t.configure.perUser('bob', drop, 'repos');
      expect(t.connections.rows.size).toBe(2);
    });

    it("leaves a perUser connector's connection to the hub: none made or configured again by hand", async () => {
      const t = setup([perUser('drop')], { answer: () => done({}) });
      await expect(
        t.configure.asUser('ana', 'drop', 'repos', { answers: {} }),
      ).rejects.toThrow(PerUserConnectorError);
      const drop = (await t.connectorRows.find('drop'))!;
      const { connection } = await t.configure.perUser('ana', drop, 'repos');
      await expect(
        t.configure.again('ana', connection!.id, { answers: {} }),
      ).rejects.toThrow(PerUserConnectorError);
      // someone else's is none to them, as any connection is
      await expect(
        t.configure.again('bob', connection!.id, { answers: {} }),
      ).rejects.toThrow(NoSuchConnectionError);
      expect(t.transport.requests).toHaveLength(1);
    });

    it("makes the hub's connection of a perUser connector alone", async () => {
      const t = setup([builtin('canvas')], { answer: () => done({}) });
      const canvas = (await t.connectorRows.find('canvas'))!;
      await expect(t.configure.perUser('ana', canvas, 'token')).rejects.toThrow(
        NoSuchConnectorError,
      );
      expect(t.transport.requests).toEqual([]);
    });

    it('makes as many as asked of a kind that makes many', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ label: answersOf(r).repo }),
      });
      for (const repo of ['a', 'b'])
        await t.configure.asUser('ana', 'canvas', 'repos', {
          answers: { repo },
        });
      expect(t.connections.rows.size).toBe(2);
    });

    it('is one connection for the same account of the source, configured again', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: '4242', label: answersOf(r).label }),
      });
      const first = await t.configure.asUser('ana', 'canvas', 'repos', {
        answers: { label: 'old' },
      });
      await expect(
        t.configure.asUser('ana', 'canvas', 'token', {
          answers: { label: 'other kind' },
        }),
      ).rejects.toThrow(AccountConnectedError);
      const same = await t.configure.asUser('ana', 'canvas', 'repos', {
        answers: { label: 'new' },
      });
      expect(same.connection!.id).toBe(first.connection!.id);
      expect(same.connection!.snapshot).toMatchObject({
        label: 'new',
        epoch: 1,
      });
    });
  });

  describe('again', () => {
    it("configures the owner's connection anew, active again", async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) =>
          done({ identity: '4242', settings: { n: answersOf(r).n } }),
      });
      const { connection } = await t.configure.asUser(
        'ana',
        'canvas',
        'token',
        {
          answers: { n: '1' },
        },
      );
      await t.owned.reject(connection!.id);
      const again = await t.configure.again('ana', connection!.id, {
        answers: { n: '2' },
      });
      expect(again.connection!.id).toBe(connection!.id);
      expect(again.connection!.snapshot).toMatchObject({
        status: 'active',
        settings: { n: '2' },
        epoch: 2,
      });
    });

    it('puts a new connection in its place for another account of the source', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: answersOf(r).who }),
      });
      const { connection: old } = await t.configure.asUser(
        'ana',
        'canvas',
        'token',
        { answers: { who: '4242' } },
      );
      const { connection } = await t.configure.again('ana', old!.id, {
        answers: { who: '5151' },
      });
      expect(connection!.id).not.toBe(old!.id);
      expect([...t.connections.rows.keys()]).toEqual([connection!.id]);
      expect(t.events.published).toContainEqual(
        new ConnectionRemovedEvent(old!.id, 'canvas'),
      );
    });

    it("is no one's but the owner's, or an admin's for a group's", async () => {
      const t = setup([builtin('canvas')], { admins: ['root'] });
      const { connection } = await t.configure.asUser(
        'ana',
        'canvas',
        'token',
        {
          answers: {},
        },
      );
      await expect(
        t.configure.again('root', connection!.id, { answers: {} }),
      ).rejects.toMatchObject({ reason: 'NO_SUCH_CONNECTION' });
      const { connection: wiki } = await t.configure.forGroup(
        'root',
        'all',
        'canvas',
        'wiki',
        { answers: {} },
      );
      await expect(
        t.configure.again('ana', wiki!.id, { answers: {} }),
      ).rejects.toMatchObject({ reason: 'NO_SUCH_CONNECTION' });
      await expect(
        t.configure.again('root', wiki!.id, { answers: {} }),
      ).resolves.toHaveProperty('connection');
    });
  });
});
