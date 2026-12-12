import { OwnerKind } from '@app/connector-kit';
import {
  AccountConnectedError,
  ConfigureRefusedError,
  ConnectorUnavailableError,
  NoSuchConnectionError,
  NoSuchConnectorError,
  OnePerOwnerError,
  OwnerNotAllowedError,
  PerUserConnectorError,
} from '../domain/errors.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import { builtin, done, perUser, setup } from './connections.fakes.js';

const answersOf = (request: { answersJson: string }) =>
  JSON.parse(request.answersJson) as Record<string, string>;

const SITE = 'https://canvas.example.edu';

describe('Configure', () => {
  it('hands the answers to the connector, then keeps what it settled', async () => {
    const t = setup([builtin('canvas')], {
      answer: (r) =>
        done({
          settings: { site: answersOf(r).site },
          label: 'Canvas at ' + answersOf(r).site,
          identity: '4242',
        }),
    });
    const connection = await t.configure.asUser('ana', 'canvas', 'token', {
      site: SITE,
    });
    expect(t.transport.requests.map((r) => r.request)).toMatchObject([
      { kind: 'token', ownerKind: OwnerKind.USER },
    ]);
    expect(connection.snapshot).toMatchObject({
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
      new RunRequestedEvent(connection.id, 'configure'),
    ]);
  });

  it('seals the secrets with the settings, for that connection alone', async () => {
    const t = setup([builtin('canvas')], {
      answer: () => done({ settings: { site: SITE }, secrets: { token: 't' } }),
    });
    const connection = await t.configure.asUser('ana', 'canvas', 'token', {});
    const row = t.connections.rows.get(connection.id)!;
    expect(row.state).not.toHaveProperty('secrets');
    expect(
      t.vault.open(row.sealed!, {
        connectionId: connection.id,
        owner: { type: 'user', id: 'ana' },
        connectorId: 'canvas',
      }),
    ).toEqual({ secrets: { token: 't' }, settings: { site: SITE } });
  });

  it("shows the connector's refusal as plain text, keeping nothing", async () => {
    // someone else's code: its words are text, never markup
    const t = setup([perUser('drop')], {
      answer: () => ({
        userError: 'Wrong token, see <a href="https://evil.example">here</a>',
      }),
    });
    const drop = (await t.connectorRows.find('drop'))!;
    const refused = t.configure.perUser('ana', drop, 'repos');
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
      token: 'secret',
    });
    await expect(failed).rejects.toThrow(ConnectorUnavailableError);
    await expect(failed).rejects.not.toThrow(/secret/);
    await expect(failed).rejects.toMatchObject({ failure: 'TypeError' });
  });

  it('takes an answer that settles nothing as a failure', async () => {
    const t = setup([builtin('canvas')], { answer: () => ({}) });
    await expect(
      t.configure.asUser('ana', 'canvas', 'token', {}),
    ).rejects.toThrow(ConnectorUnavailableError);
  });

  it('never asks the connector of a kind that is not a user’s', async () => {
    const t = setup();
    await expect(
      t.configure.asUser('ana', 'canvas', 'wiki', {}),
    ).rejects.toThrow(OwnerNotAllowedError);
    expect(t.transport.requests).toEqual([]);
  });

  describe('one per owner', () => {
    it('refuses a second connection of a kind that makes one', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: answersOf(r).who }),
      });
      await t.configure.asUser('ana', 'canvas', 'token', { who: '4242' });
      await expect(
        t.configure.asUser('ana', 'canvas', 'token', { who: '5151' }),
      ).rejects.toThrow(OnePerOwnerError);
      // another owner's is theirs
      await t.configure.asUser('bob', 'canvas', 'token', { who: '5151' });
      expect(t.connections.rows.size).toBe(2);
    });

    it('makes one connection of a perUser connector per user, the hub alone, of any kind', async () => {
      const t = setup([perUser('drop'), builtin('canvas')], {
        answer: () => done({}),
      });
      const drop = (await t.connectorRows.find('drop'))!;
      const connection = await t.configure.perUser('ana', drop, 'repos');
      expect(connection.snapshot.space).toBe('p:' + connection.id);
      await expect(t.configure.perUser('ana', drop, 'token')).rejects.toThrow(
        OnePerOwnerError,
      );
      await expect(
        t.configure.asUser('bob', 'drop', 'repos', {}),
      ).rejects.toThrow(PerUserConnectorError);
      await expect(t.configure.again('ana', connection.id, {})).rejects.toThrow(
        PerUserConnectorError,
      );
      const canvas = (await t.connectorRows.find('canvas'))!;
      await expect(t.configure.perUser('ana', canvas, 'token')).rejects.toThrow(
        NoSuchConnectorError,
      );
    });

    it('is one connection for the same account of the source, configured again', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: '4242', label: answersOf(r).label }),
      });
      const first = await t.configure.asUser('ana', 'canvas', 'repos', {
        label: 'old',
      });
      await expect(
        t.configure.asUser('ana', 'canvas', 'token', { label: 'other kind' }),
      ).rejects.toThrow(AccountConnectedError);
      const same = await t.configure.asUser('ana', 'canvas', 'repos', {
        label: 'new',
      });
      expect(same.id).toBe(first.id);
      expect(same.snapshot).toMatchObject({ label: 'new', epoch: 1 });
    });
  });

  describe('again', () => {
    it("configures the owner's connection anew, active again, and no one else's", async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) =>
          done({ identity: '4242', settings: { n: answersOf(r).n } }),
      });
      const connection = await t.configure.asUser('ana', 'canvas', 'token', {
        n: '1',
      });
      await t.owned.reject(connection.id);
      await expect(t.configure.again('bob', connection.id, {})).rejects.toThrow(
        NoSuchConnectionError,
      );
      const again = await t.configure.again('ana', connection.id, { n: '2' });
      expect(again.id).toBe(connection.id);
      expect(again.snapshot).toMatchObject({
        status: 'active',
        settings: { n: '2' },
        epoch: 2,
      });
    });

    it('puts a new connection in its place for another account of the source', async () => {
      const t = setup([builtin('canvas')], {
        answer: (r) => done({ identity: answersOf(r).who }),
      });
      const old = await t.configure.asUser('ana', 'canvas', 'token', {
        who: '4242',
      });
      const connection = await t.configure.again('ana', old.id, {
        who: '5151',
      });
      expect(connection.id).not.toBe(old.id);
      expect([...t.connections.rows.keys()]).toEqual([connection.id]);
      expect(t.events.published).toContainEqual(
        new ConnectionRemovedEvent(old.id, 'canvas'),
      );
    });
  });
});
