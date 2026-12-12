import { RunInitiator } from '@app/connector-kit';
import { manifest } from '../domain/connectors.fixtures.js';
import { ConnectionRemovedEvent, RunRequestedEvent } from '../domain/events.js';
import { builtin, done, form, setup } from './connections.fakes.js';
import { seedDocument, type SeedDocument } from './seed.js';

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

const sectionOf = (answersJson: string) => {
  const answers = JSON.parse(answersJson) as Record<string, string>;
  return done({
    settings: answers,
    label: answers.name,
    identity: answers.url,
  });
};

// acs's manifest, as it announces it: it opens its own runs
const acsManifest = {
  ...manifest('acs', [
    {
      id: 'department',
      title: 'Department courses',
      multiple: true,
      owners: ['OWNER_KIND_GROUP'],
      fields: [
        {
          key: 'courses',
          label: 'Courses',
          type: 'FIELD_TYPE_TEXT',
          required: true,
        },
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
};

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

const run = () => setup([website], { answer: (r) => sectionOf(r.answersJson) });

describe('Seed', () => {
  it('makes what the document declares, then changes nothing on a second run', async () => {
    const t = run();
    const first = await t.seed.apply(doc(base));
    expect(first.map((l) => l.outcome)).toEqual([
      'created',
      'created',
      'created',
    ]);
    const [ftn] = t.directory.rows;
    expect(ftn).toMatchObject({ slug: 'ftn', name: 'FTN' });
    const made = [...t.connections.rows.values()].map((r) => r.state);
    expect(made).toMatchObject([
      {
        connectorId: 'website',
        kind: 'section',
        owner: { type: 'group', id: 'all' },
        label: 'News',
        settings: { url: 'https://faculty.example.edu', name: 'News' },
        status: 'active',
      },
      { owner: { type: 'group', id: ftn.id }, label: 'Programmes' },
    ]);
    const before = structuredClone([...t.connections.rows.values()]);
    const published = t.events.published.length;

    const second = await t.seed.apply(doc(base));
    expect(second.map((l) => l.outcome)).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
    ]);
    expect([...t.connections.rows.values()]).toEqual(before);
    expect(t.directory.calls).toEqual(['create ftn']);
    expect(t.events.published).toHaveLength(published);
  });

  it('updates the settings of the connection there is, and the group’s domains', async () => {
    const t = run();
    await t.seed.apply(doc(base));
    const [news] = [...t.connections.rows.values()];
    const edited = structuredClone(base);
    edited.groups[0].emailDomains.push('ftn.uns.ac.rs');
    Object.assign(edited.connections[0].settings, { files: true });

    const lines = await t.seed.apply(doc(edited));
    expect(lines.map((l) => l.outcome)).toEqual([
      'updated',
      'updated',
      'unchanged',
    ]);
    expect(t.directory.rows[0].emailDomains).toEqual([
      'uns.ac.rs',
      'ftn.uns.ac.rs',
    ]);
    const row = t.connections.rows.get(news.state.id)!;
    expect(row.state.settings).toMatchObject({ files: true });
    expect(row.state.epoch).toBe(1);
    expect(t.connections.rows.size).toBe(2);
    expect(t.events.published).toContainEqual(
      new RunRequestedEvent(news.state.id, 'configure'),
    );
  });

  it('matches a connection by its name, so a changed address keeps one', async () => {
    const t = run();
    await t.seed.apply(doc(base));
    const edited = structuredClone(base);
    edited.connections[1].settings.url = 'https://faculty.example.edu/q';

    const lines = await t.seed.apply(doc(edited));
    // another account of the source: a new connection in the old one's place
    expect(lines[2].outcome).toBe('created');
    const labels = [...t.connections.rows.values()].map((r) => r.state.label);
    expect(labels.sort()).toEqual(['News', 'Programmes']);
  });

  it('fails a connection of an unknown connector or group, and seeds the rest', async () => {
    const t = run();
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

  it('fails a connection whose connector asks for another step', async () => {
    const t = setup([website], { answer: () => form('token') });
    const [line] = await t.seed.apply(
      doc({ connections: [base.connections[0]] }),
    );
    expect(line).toMatchObject({
      outcome: 'failed',
      detail: expect.stringMatching(/another step/),
    });
    expect(t.connections.rows.size).toBe(0);
  });

  it('skips an external connector’s connection till it announces itself, then checks it against its fields', async () => {
    const t = run();
    const acs = {
      // as the seeds from before grpc alone still say it
      connectors: [{ id: 'acs', transport: 'grpc', url: null }],
      connections: [
        {
          connector: 'acs',
          owner: { group: 'all' },
          name: 'ACS',
          settings: { courses: '3315,469', repository: 'content' },
        },
      ],
    };
    expect(await t.seed.apply(doc(acs))).toMatchObject([
      { what: 'connector acs', outcome: 'created' },
      { outcome: 'skipped', detail: expect.stringMatching(/announced/) },
    ]);
    expect(t.connectorRows.rows.get('acs')).toMatchObject({
      transport: 'grpc',
    });

    await t.registry.announce('acs', acsManifest);
    expect(await t.seed.apply(doc(acs))).toMatchObject([
      { outcome: 'unchanged' },
      { outcome: 'created' },
    ]);
    const [row] = [...t.connections.rows.values()];
    expect(row.state).toMatchObject({
      kind: 'department',
      label: 'ACS',
      settings: { courses: '3315,469', repository: 'content' },
      identity: null,
    });
    expect(t.transport.requests).toEqual([]);
    expect((await t.seed.apply(doc(acs)))[1].outcome).toBe('unchanged');

    acs.connections[0].settings.repository = 'everything';
    expect((await t.seed.apply(doc(acs)))[1]).toMatchObject({
      outcome: 'failed',
      detail: 'repository: one of off, content',
    });
  });

  it('removes a connection marked removed, as an admin would, and nothing on later runs', async () => {
    const t = run();
    await t.seed.apply(doc(base));
    const [news] = [...t.connections.rows.values()];
    const marked = {
      ...base,
      connections: [{ ...base.connections[0], removed: true }],
    };

    const first = await t.seed.apply(doc(marked));
    expect(first.at(-1)).toMatchObject({
      outcome: 'removed',
      detail: news.state.id,
    });
    expect([...t.connections.rows.values()].map((r) => r.state.label)).toEqual([
      'Programmes',
    ]);
    expect(
      t.events.published.some(
        (e) =>
          e instanceof ConnectionRemovedEvent &&
          e.connectionId === news.state.id,
      ),
    ).toBe(true);

    const second = await t.seed.apply(doc(marked));
    expect(second.at(-1)).toMatchObject({
      outcome: 'unchanged',
      detail: 'none there',
    });
    expect(t.connections.rows.size).toBe(1);
  });

  it('removes only the connection of the group the entry names', async () => {
    const t = run();
    const same = {
      connector: 'website',
      settings: { url: 'https://faculty.example.edu', name: 'News' },
    };
    await t.seed.apply(
      doc({
        groups: base.groups,
        connections: [
          { ...same, owner: { group: 'all' } },
          { ...same, owner: { group: 'ftn' } },
        ],
      }),
    );
    const [ftn] = t.directory.rows;
    await t.seed.apply(
      doc({
        groups: base.groups,
        connections: [{ ...same, owner: { group: 'all' }, removed: true }],
      }),
    );
    expect([...t.connections.rows.values()].map((r) => r.state.owner)).toEqual([
      { type: 'group', id: ftn.id },
    ]);
  });

  it('finds a connection to remove by its label when its connector no longer settles it', async () => {
    let gone = false;
    const t = setup([website], {
      answer: (r) =>
        gone ? { userError: 'No such site' } : sectionOf(r.answersJson),
    });
    await t.seed.apply(doc(base));
    gone = true;
    const lines = await t.seed.apply(
      doc({
        ...base,
        connections: [{ ...base.connections[0], removed: true }],
      }),
    );
    expect(lines.at(-1)).toMatchObject({ outcome: 'removed' });
    expect([...t.connections.rows.values()].map((r) => r.state.label)).toEqual([
      'Programmes',
    ]);
  });

  it('leaves the group of everyone undeclared', async () => {
    const t = run();
    expect(() => doc({ groups: [{ name: 'Everyone' }] })).toThrow();
    const lines = await t.seed.apply(
      doc({ groups: [{ id: 'ftn', name: 'FTN' }] }),
    );
    expect(lines).toMatchObject([{ outcome: 'created' }]);
  });
});
