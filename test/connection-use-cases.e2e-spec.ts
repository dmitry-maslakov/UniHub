import { OwnerKind, RunInitiator } from '@app/connector-kit';
import {
  seedDocument,
  type SeedDocument,
} from '../src/connections/application/seed.js';
import {
  AccountConnectedError,
  ConfigureRefusedError,
  ConnectorExistsError,
  ConnectorUnavailableError,
  InvalidManifestError,
  NoSuchConnectionError,
  NoSuchConnectorError,
  NoSuchKeyError,
  OnePerOwnerError,
  OwnerNotAllowedError,
  PerUserConnectorError,
  UnreadableSecretsError,
} from '../src/connections/domain/errors.js';
import {
  ConnectionRemovedEvent,
  RunRequestedEvent,
} from '../src/connections/domain/events.js';
import { hashOfKey } from '../src/connections/domain/keys.js';
import {
  builtin,
  connectionsRig,
  done,
  manifest,
  perUser,
  type ConnectionsRig,
} from './connections-rig.js';

// Connections' use cases on Postgres (connections-rig.ts): Configure,
// Connections, Connectors and their keys, OwnConnections, the course
// settings and placements, and the Seed

const SITE = 'https://canvas.example.edu';
const answersOf = (request: { answersJson: string }) =>
  JSON.parse(request.answersJson) as Record<string, string>;

let t: ConnectionsRig;
afterEach(() => t?.close());

const rig = async (...args: Parameters<typeof connectionsRig>) =>
  (t = await connectionsRig(...args));
const has = async (id: string) =>
  (await t.connections()).some((c) => c.id === id);

describe('Connections', () => {
  // ana's own Canvas connection with a token, and a wiki of group ftn's and
  // one of everyone's, which the seed made
  async function world() {
    await rig([builtin('canvas')], {
      answer: (r) =>
        r.kind === 'token'
          ? done({ settings: { site: SITE }, secrets: { token: 't' } })
          : done({ label: answersOf(r).label }),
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
    return { own, wiki, everyone };
  }

  it("are read through by their owner and their groups' members", async () => {
    const { own, wiki, everyone } = await world();
    // of this world's: other specs' connections of everyone are there too
    const ours = new Set([own.id, wiki.id, everyone.id]);
    const ids = async (user: string) =>
      (await t.owned.accessible(user))
        .map(({ id }) => id)
        .filter((id) => ours.has(id))
        .sort();
    expect(await ids('ana')).toEqual([own.id, wiki.id, everyone.id].sort());
    expect(await ids('bob')).toEqual([wiki.id, everyone.id].sort());
    expect(await ids('eve')).toEqual([everyone.id]);
  });

  it("are removed, synced and configured again by their owner alone, a group's by no user", async () => {
    const { own, wiki } = await world();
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
    expect(await has(own.id)).toBe(false);
    expect(t.events.published).toEqual([
      new RunRequestedEvent(own.id, 'manual'),
      new ConnectionRemovedEvent(own.id, 'canvas'),
    ]);
  });

  it("of a perUser connector aren't read now by hand", async () => {
    await rig([builtin('canvas'), perUser('drop')]);
    const own = await t.own.ensure('ana', 'drop');
    await expect(t.owned.requestRun('ana', own.id)).rejects.toThrow(
      PerUserConnectorError,
    );
  });

  it('of a deleted user go with them', async () => {
    const { own, wiki } = await world();
    await t.owned.removeAllOf('ana');
    expect(await has(own.id)).toBe(false);
    expect(await has(wiki.id)).toBe(true);
    expect(t.events.published).toEqual([
      new ConnectionRemovedEvent(own.id, 'canvas'),
    ]);
  });

  it('give a run their secrets while their settings are the sealed ones, and are read no more once the source refuses them', async () => {
    const { own } = await world();
    expect(await t.owned.withSecrets(own.id)).toMatchObject({
      secrets: { token: 't' },
    });
    // the settings changed in the database, by someone without the keys
    await t.db.connection.update({
      where: { id: own.id },
      data: { settings: { site: 'https://evil.example' } },
    });
    await expect(t.owned.withSecrets(own.id)).rejects.toThrow(
      UnreadableSecretsError,
    );

    await t.owned.reject(own.id);
    const connection = (await t.owned.accessible('ana')).find(
      (c) => c.id === own.id,
    )!;
    expect(connection.snapshot).toMatchObject({ status: 'rejected', epoch: 1 });
    expect(connection.readableAt(new Date())).toBe(false);
  });
});

describe('Configure', () => {
  it('hands the answers to the connector, then keeps what it settled, its secrets sealed for it alone', async () => {
    await rig([builtin('canvas')], {
      answer: (r) =>
        done({
          settings: { site: answersOf(r).site },
          secrets: { token: 't' },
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
    expect(
      t.vault.open((await t.sealedOf(connection.id))!, {
        connectionId: connection.id,
        owner: { type: 'user', id: 'ana' },
        connectorId: 'canvas',
      }),
    ).toEqual({ secrets: { token: 't' }, settings: { site: SITE } });
  });

  it("shows the connector's refusal as plain text, keeping nothing", async () => {
    // someone else's code: its words are text, never markup
    await rig([perUser('drop')], {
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
    expect(await t.connections()).toEqual([]);
  });

  it('names nothing of a connector that fails, and never asks it of a kind that is not a user’s', async () => {
    await rig([builtin('canvas')], {
      answer: () => {
        throw new TypeError('fetch failed for token=secret');
      },
    });
    const failed = t.configure.asUser('ana', 'canvas', 'token', {
      token: 'secret',
    });
    await expect(failed).rejects.toThrow(ConnectorUnavailableError);
    await expect(failed).rejects.not.toThrow(/secret/);
    await expect(
      t.configure.asUser('ana', 'canvas', 'wiki', {}),
    ).rejects.toThrow(OwnerNotAllowedError);
    expect(t.transport.requests).toHaveLength(1);
  });

  it('refuses a second connection of a kind that makes one, another owner’s being theirs', async () => {
    await rig([builtin('canvas')], {
      answer: (r) => done({ identity: answersOf(r).who }),
    });
    await t.configure.asUser('ana', 'canvas', 'token', { who: '4242' });
    await expect(
      t.configure.asUser('ana', 'canvas', 'token', { who: '5151' }),
    ).rejects.toThrow(OnePerOwnerError);
    await t.configure.asUser('bob', 'canvas', 'token', { who: '5151' });
    expect(await t.connections()).toHaveLength(2);
  });

  it('makes one connection of a perUser connector per user, the hub alone', async () => {
    await rig([perUser('drop'), builtin('canvas')]);
    const drop = (await t.connectorRows.find('drop'))!;
    const connection = await t.configure.perUser('ana', drop, 'repos');
    expect(connection.snapshot.space).toBe('p:' + connection.id);
    await expect(t.configure.perUser('ana', drop, 'token')).rejects.toThrow(
      OnePerOwnerError,
    );
    await expect(
      t.configure.asUser('bob', 'drop', 'repos', {}),
    ).rejects.toThrow(PerUserConnectorError);
    const canvas = (await t.connectorRows.find('canvas'))!;
    await expect(t.configure.perUser('ana', canvas, 'token')).rejects.toThrow(
      NoSuchConnectorError,
    );
  });

  it('is one connection for the same account of the source, configured again', async () => {
    await rig([builtin('canvas')], {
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

  it("configures the owner's connection again, active again, or a new one in its place for another account", async () => {
    await rig([builtin('canvas')], {
      answer: (r) =>
        done({ identity: answersOf(r).who, settings: { n: answersOf(r).n } }),
    });
    const connection = await t.configure.asUser('ana', 'canvas', 'token', {
      who: '4242',
      n: '1',
    });
    await t.owned.reject(connection.id);
    const again = await t.configure.again('ana', connection.id, {
      who: '4242',
      n: '2',
    });
    expect(again.id).toBe(connection.id);
    expect(again.snapshot).toMatchObject({
      status: 'active',
      settings: { n: '2' },
      epoch: 2,
    });

    const other = await t.configure.again('ana', connection.id, {
      who: '5151',
    });
    expect(other.id).not.toBe(connection.id);
    expect((await t.connections()).map((c) => c.id)).toEqual([other.id]);
    expect(t.events.published).toContainEqual(
      new ConnectionRemovedEvent(connection.id, 'canvas'),
    );
  });
});

describe('Connectors', () => {
  it('keeps the built-in ones found, under their own names, perUser ones as personal', async () => {
    await rig([], { names: ['found-a', 'found-drop'] });
    t.builtinFound.manifests = [manifest('found-a'), manifest('found-drop')];
    t.builtinFound.traits = {
      'found-drop': { perUser: true, confirms: false },
    };
    await t.registry.onApplicationBootstrap();
    expect(await t.registry.get('found-a')).toMatchObject({
      transport: 'builtin',
      trust: 'trusted',
    });
    expect(await t.registry.get('found-drop')).toMatchObject({
      trust: 'personal',
      perUser: true,
      confirms: false,
    });
    t.builtinFound.manifests = [manifest('found-a'), manifest('found-a')];
    await expect(t.registry.onApplicationBootstrap()).rejects.toThrow(
      /two built-in connectors are named "found-a"/,
    );
  });

  it("won't take a built-in name an external connector has", async () => {
    await rig([], { names: ['taken'] });
    await t.registry.register('taken');
    t.builtinFound.manifests = [manifest('taken')];
    await expect(t.registry.onApplicationBootstrap()).rejects.toThrow(
      ConnectorExistsError,
    );
  });

  it('takes what an external connector says it is, of its own name alone', async () => {
    await rig([builtin('canvas')], { names: ['acs'] });
    await t.registry.register('acs');
    await expect(t.registry.register('acs')).rejects.toThrow(
      ConnectorExistsError,
    );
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
  });

  it("keep an external connector's keys by their hash, theirs till revoked", async () => {
    await rig([builtin('canvas')], { names: ['acs'] });
    await t.registry.register('acs');
    const { id, key } = await t.keys.issue('acs');
    expect(key).toMatch(/^ck_[\w-]{43}$/);
    expect(
      await t.db.connectorKey.findMany({ where: { connectorId: 'acs' } }),
    ).toMatchObject([{ id, hash: hashOfKey(key) }]);
    await expect(t.keys.issue('canvas')).rejects.toThrow(NoSuchConnectorError);
    expect(await t.keys.connectorOf(key)).toBe('acs');
    expect(await t.keys.connectorOf(hashOfKey(key))).toBeNull();
    await t.keys.revoke('acs', id);
    expect(await t.keys.connectorOf(key)).toBeNull();
    await expect(t.keys.revoke('acs', id)).rejects.toThrow(NoSuchKeyError);
  });
});

describe('OwnConnections', () => {
  // what uploads' connector settles: no answers, one account, the user's own
  const own = () => done({ label: 'My files', identity: 'own' });

  it("makes the user's connection of a perUser connector on first use, then finds it", async () => {
    await rig([perUser('uploads'), builtin('canvas')], { answer: own });
    expect(await t.own.of('ana', 'uploads')).toBeNull();
    const made = await t.own.ensure('ana', 'uploads');
    expect(made.snapshot).toMatchObject({
      owner: { type: 'user', id: 'ana' },
      space: `p:${made.id}`,
    });
    expect((await t.own.ensure('ana', 'uploads')).id).toBe(made.id);
    expect((await t.own.ensure('bo', 'uploads')).id).not.toBe(made.id);
    await expect(t.own.ensure('ana', 'canvas')).rejects.toThrow(
      NoSuchConnectorError,
    );
  });

  it('makes one connection of two first uses at once', async () => {
    await rig([perUser('uploads')], {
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
    expect(await t.connections()).toHaveLength(1);
  });
});

it("keeps each user's course modes and placements, and lets a deleted user's go", async () => {
  await rig([]);
  const os = { space: 'canvas', key: 'os' };
  const net = { space: 'canvas', key: 'net' };
  const wiki = { space: 'pmwiki', key: 'os' };
  await t.settings.set('ana', [wiki, os], 'background');
  await t.settings.set('ana', [os, net], 'search');
  await t.settings.set('bo', [os], 'main');
  await t.settings.reset('ana', [os]);
  expect(await t.settings.of('ana')).toEqual([
    { ...net, mode: 'search' },
    { ...wiki, mode: 'background' },
  ]);

  await t.placements.set('ana', { ...os, into: net, year: 2026 });
  await t.placements.set('ana', { ...os, into: wiki, year: null });
  await t.placements.set('bo', { ...os, into: net, year: null });
  expect(await t.placements.of('ana')).toEqual([
    { ...os, into: wiki, year: null },
  ]);
  expect(await t.placements.remove('ana', net)).toBe(false);

  await t.settings.removeAllOf('ana');
  await t.placements.removeAllOf('ana');
  expect(await t.settings.of('ana')).toEqual([]);
  expect(await t.placements.of('ana')).toEqual([]);
  expect(await t.settings.of('bo')).toEqual([{ ...os, mode: 'main' }]);
  expect(await t.placements.of('bo')).toHaveLength(1);
});

describe('Seed', () => {
  // a site's section, as the website connector settles it: its name the
  // label, its address the account of the source
  const website = builtin('website', [
    {
      id: 'section',
      title: 'A section',
      multiple: true,
      owners: ['OWNER_KIND_GROUP'],
    },
  ]);
  const doc = (input: object): SeedDocument => seedDocument.parse(input);
  const base = {
    groups: [{ id: 'ftn', name: 'FTN', emailDomains: ['uns.ac.rs'] }],
    connections: [
      {
        connector: 'website',
        owner: { group: 'all' },
        settings: { url: 'https://faculty.example.edu', name: 'News' },
      },
      {
        connector: 'website',
        owner: { group: 'ftn' },
        name: 'Programmes',
        settings: { url: 'https://faculty.example.edu/p', name: 'Programmes' },
      },
    ],
  };
  const seeded = () =>
    rig([website], {
      names: ['acs'],
      answer: (r) => {
        const answers = answersOf(r);
        return done({
          settings: answers,
          label: answers.name,
          identity: answers.url,
        });
      },
    });
  const labels = async () =>
    (await t.connections()).map((c) => c.snapshot.label).sort();

  it('makes what the document declares, then changes nothing; updates what changed', async () => {
    await seeded();
    expect((await t.seed.apply(doc(base))).map((l) => l.outcome)).toEqual([
      'created',
      'created',
      'created',
    ]);
    const [ftn] = t.directory.rows;
    expect((await t.connections()).map((c) => c.snapshot)).toMatchObject([
      { owner: { type: 'group', id: 'all' }, label: 'News' },
      { owner: { type: 'group', id: ftn.id }, label: 'Programmes' },
    ]);
    const published = t.events.published.length;
    expect((await t.seed.apply(doc(base))).map((l) => l.outcome)).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
    ]);
    expect(t.events.published).toHaveLength(published);

    const edited = structuredClone(base);
    edited.groups[0].emailDomains.push('ftn.uns.ac.rs');
    Object.assign(edited.connections[0].settings, { files: true });
    expect((await t.seed.apply(doc(edited))).map((l) => l.outcome)).toEqual([
      'updated',
      'updated',
      'unchanged',
    ]);
    const [news] = await t.connections();
    expect(news.snapshot).toMatchObject({
      settings: { files: true },
      epoch: 1,
    });
  });

  it('fails a connection of an unknown connector or group, and seeds the rest', async () => {
    await seeded();
    const lines = await t.seed.apply(
      doc({
        connections: [
          { connector: 'nope', owner: { group: 'all' }, settings: {} },
          { ...base.connections[1], owner: { group: 'nobody' } },
          base.connections[0],
        ],
      }),
    );
    expect(lines).toMatchObject([
      { outcome: 'failed', detail: 'no connector "nope"' },
      { outcome: 'failed', detail: 'no group "nobody"' },
      { outcome: 'created' },
    ]);
  });

  it('skips an external connector’s connection till it announces itself, then checks it against its fields', async () => {
    await seeded();
    const acs = {
      connectors: [{ id: 'acs', transport: 'grpc' }],
      connections: [
        {
          connector: 'acs',
          owner: { group: 'all' },
          name: 'ACS',
          settings: { courses: '3315', repository: 'content' },
        },
      ],
    };
    expect(await t.seed.apply(doc(acs))).toMatchObject([
      { what: 'connector acs', outcome: 'created' },
      { outcome: 'skipped', detail: expect.stringMatching(/announced/) },
    ]);
    await t.registry.announce('acs', {
      ...manifest('acs', [
        {
          id: 'department',
          title: 'Department courses',
          multiple: true,
          owners: ['OWNER_KIND_GROUP'],
          fields: [
            { key: 'courses', label: 'Courses', type: 'FIELD_TYPE_TEXT' },
            {
              key: 'repository',
              label: 'Repository',
              type: 'FIELD_TYPE_SELECT',
              options: [
                { value: 'off', label: 'Off' },
                { value: 'content', label: 'Files' },
              ],
            },
          ],
        },
      ]),
      initiator: RunInitiator.CONNECTOR,
    });
    expect((await t.seed.apply(doc(acs)))[1].outcome).toBe('created');
    expect(t.transport.requests).toEqual([]);
    acs.connections[0].settings.repository = 'everything';
    expect((await t.seed.apply(doc(acs)))[1]).toMatchObject({
      outcome: 'failed',
      detail: 'repository: one of off, content',
    });
  });

  it('removes a connection marked removed, of the group the entry names alone, and nothing on later runs', async () => {
    await seeded();
    await t.seed.apply(doc(base));
    const marked = {
      ...base,
      connections: [{ ...base.connections[0], removed: true }],
    };
    expect((await t.seed.apply(doc(marked))).at(-1)).toMatchObject({
      outcome: 'removed',
    });
    expect(await labels()).toEqual(['Programmes']);
    expect((await t.seed.apply(doc(marked))).at(-1)).toMatchObject({
      outcome: 'unchanged',
      detail: 'none there',
    });
  });
});
