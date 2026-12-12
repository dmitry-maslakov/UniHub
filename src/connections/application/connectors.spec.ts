import { RunInitiator } from '@app/connector-kit';
import {
  ConnectorExistsError,
  InvalidManifestError,
  NoSuchConnectorError,
  NoSuchKeyError,
} from '../domain/errors.js';
import { hashOfKey } from '../domain/keys.js';
import { builtin, manifest, perUser, setup } from './connections.fakes.js';

describe('Connectors', () => {
  it('keeps the built-in ones found, checked, under their own names', async () => {
    const t = setup([]);
    t.builtinFound.manifests = [manifest('canvas'), manifest('git')];
    await t.registry.onApplicationBootstrap();
    expect(await t.registry.get('canvas')).toMatchObject({
      transport: 'builtin',
      trust: 'trusted',
      manifest: { connector: 'canvas' },
    });

    t.builtinFound.manifests = [manifest('git'), manifest('git')];
    await expect(t.registry.onApplicationBootstrap()).rejects.toThrow(
      /two built-in connectors are named "git"/,
    );
  });

  it('keeps a built-in one that declares itself perUser as personal', async () => {
    const t = setup([]);
    t.builtinFound.manifests = [manifest('drop')];
    t.builtinFound.traits = { drop: { perUser: true, confirms: false } };
    await t.registry.onApplicationBootstrap();
    expect(await t.registry.get('drop')).toMatchObject({
      transport: 'builtin',
      trust: 'personal',
      perUser: true,
      confirms: false,
    });
  });

  it("won't take a built-in name an external connector has", async () => {
    const t = setup([]);
    await t.registry.register('canvas');
    t.builtinFound.manifests = [manifest('canvas')];
    await expect(t.registry.onApplicationBootstrap()).rejects.toThrow(
      ConnectorExistsError,
    );
  });

  it('offers a user what they may connect, a perUser one with no kind', async () => {
    const t = setup([
      builtin('canvas'),
      { ...builtin('quiet'), manifest: null },
      perUser('drop'),
    ]);
    expect(
      (await t.registry.offered()).map(({ connector, kinds }) => [
        connector.id,
        kinds.map((k) => k.id),
      ]),
    ).toEqual([
      ['canvas', ['token', 'repos']],
      ['drop', []],
    ]);
  });

  it('takes what an external connector says it is, of its own name alone', async () => {
    const t = setup([builtin('canvas')]);
    await t.registry.register('acs');
    await expect(t.registry.register('acs')).rejects.toThrow(
      ConnectorExistsError,
    );
    expect((await t.registry.get('acs')).manifest).toBeNull();
    // the hub calls no external connector: one opens its own runs
    await expect(t.registry.announce('acs', manifest('acs'))).rejects.toThrow(
      InvalidManifestError,
    );
    const own = { ...manifest('acs'), initiator: RunInitiator.CONNECTOR };
    await t.registry.announce('acs', own);
    expect((await t.registry.get('acs')).manifest?.connector).toBe('acs');

    await expect(
      t.registry.announce('acs', { ...own, connector: 'canvas' }),
    ).rejects.toThrow(NoSuchConnectorError);
    await expect(
      t.registry.announce('canvas', manifest('canvas')),
    ).rejects.toThrow(NoSuchConnectorError);
    const bad = { ...own, kinds: [] };
    await expect(t.registry.announce('acs', bad)).rejects.toThrow(
      InvalidManifestError,
    );
  });
});

describe('ConnectorKeys', () => {
  it('shows a key once and keeps its hash, for an external connector alone', async () => {
    const t = setup([builtin('canvas')]);
    await t.registry.register('acs');
    const { id, key } = await t.keys.issue('acs');
    expect(key).toMatch(/^ck_[\w-]{43}$/);
    expect(t.keyRows.rows).toMatchObject([{ id, hash: hashOfKey(key) }]);
    expect(JSON.stringify(t.keyRows.rows)).not.toContain(key);
    await expect(t.keys.issue('canvas')).rejects.toThrow(NoSuchConnectorError);
    await expect(t.keys.issue('none')).rejects.toThrow(NoSuchConnectorError);
  });

  it('tells whose a key is till it is revoked', async () => {
    const t = setup([]);
    await t.registry.register('acs');
    const { id, key } = await t.keys.issue('acs');
    expect(await t.keys.connectorOf(key)).toBe('acs');
    expect(await t.keys.connectorOf('ck_other')).toBeNull();
    expect(await t.keys.connectorOf(hashOfKey(key))).toBeNull();
    await t.keys.revoke('acs', id);
    expect(await t.keys.connectorOf(key)).toBeNull();
    await expect(t.keys.revoke('acs', id)).rejects.toThrow(NoSuchKeyError);
  });
});
