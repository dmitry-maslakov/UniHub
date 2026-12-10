import type { INestApplication } from '@nestjs/common';
import type { Client } from '@opensearch-project/opensearch';
import { ContentHash } from '@app/kernel';
import { CONTENT_UNREFERENCED } from '../src/catalog/contracts.js';
import { Lifecycle } from '../src/catalog/application/lifecycle.js';
import { catalogConfig } from '../src/catalog/catalog.config.js';
import { LifecycleStore } from '../src/catalog/domain/lifecycle/lifecycle.store.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import { recordsIndexName } from '../src/processing/infrastructure/search/text-index.mapping.js';
import { BlobStore } from '../src/storage/contracts.js';
import { bootApp } from './app.js';
import { testEnv, testVectors } from './env.js';
import { FakePluginsModule } from './fake-plugins.js';
import { published } from './outbox.js';
import { sha256 } from './sha256.js';
import { sourceOf, type Source } from './sources.js';

// The rules of the lifecycle that live in SQL (what is closed, what is
// removed, what a ref holds), and the way bytes go on the postgres, the
// outbox and the index: the ordering and the counting are Lifecycle's and
// ReleaseContent's unit specs'.

const connector = 'lifecycle-test';
const records = recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX, testVectors);
const WAIT = { timeout: 30_000, interval: 200 };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms);

describe('lifecycle', { timeout: 60_000 }, () => {
  let app: INestApplication;
  let source: Source;
  let prisma: PrismaService;
  let blobs: BlobStore;
  let opensearch: Client;
  let n = 0;

  // as the app has it, switched on or off
  const lifecycle = (gcEnabled = true) =>
    new Lifecycle(app.get(LifecycleStore), {
      ...app.get<ReturnType<typeof catalogConfig>>(catalogConfig.KEY),
      gcEnabled,
    } as never);
  const gc = () => lifecycle().run();

  // a file the connection holds under a name of its own; its hash
  const upload = async (name: string, content: string) => {
    const key = `${name}-${++n}`;
    await source.send([
      { key, type: 'file', title: name, contentId: `${key}@1` },
    ]);
    return { key, hash: await source.upload(`${key}@1`, content) };
  };
  const unlink = (key: string) =>
    prisma.link.deleteMany({
      where: { connectionId: source.connectionId, item: { key } },
    });
  // nothing has seen the ref for longer than the grace
  const age = (hash: string, by = 3 * DAY) =>
    prisma.contentRef.updateMany({
      where: { hash },
      data: { lastSeenAt: ago(by) },
    });
  const hasBytes = (hash: string) =>
    blobs.size(ContentHash.parse(hash)).then(
      () => true,
      () => false,
    );
  const gone = (hash: string) =>
    vi.waitFor(async () => expect(await hasBytes(hash)).toBe(false), WAIT);
  const title = async (hash: string) => {
    const { body } = await opensearch.search({
      index: records,
      body: {
        size: 10,
        query: {
          bool: {
            filter: [{ term: { kind: 'title' } }, { term: { record: hash } }],
          },
        },
      },
    });
    // its names' chunks, not the record's own entry beside them
    return body.hits.hits.filter(
      (hit) => (hit._source as { chunk?: number }).chunk !== undefined,
    ).length;
  };
  // the outbox has relayed the bytes' end
  const relayed = (hash: string) =>
    published(
      app,
      ({ topic, payload }) =>
        topic === CONTENT_UNREFERENCED &&
        (payload as { hash: string }).hash === hash,
    );

  beforeAll(async () => {
    app = await bootApp({ imports: [FakePluginsModule] });
    prisma = app.get(PrismaService);
    blobs = app.get(BlobStore);
    opensearch = app.get(OPENSEARCH);
    source = await sourceOf(app, {
      connector,
      owner: { type: 'group', id: 'all' },
    });
  });

  afterAll(() => app.close());

  it('does nothing while it is off', async () => {
    const { key, hash } = await upload('off.txt', 'lifecycle: off');
    await unlink(key);
    await age(hash);

    expect(await lifecycle(false).run()).toBeNull();

    expect(await prisma.contentRef.count({ where: { hash } })).toBe(1);
    expect(await prisma.item.count({ where: { key } })).toBe(1);
    expect(await hasBytes(hash)).toBe(true);
    // seen again, so the next sweeps leave it to the specs that count theirs
    await age(hash, 0);
  });

  it('takes the items, refs, texts, texts of processors and bytes of a connection that is deleted, and the index follows', async () => {
    const owner = await sourceOf(app, {
      connector,
      owner: { type: 'user', id: 'lifecycle-owner' },
    });
    const content = 'lifecycle: deleted\fwith its connection';
    const hash = sha256(content);
    const post = `a post of the connection ${++n}`;
    await owner.send([
      { key: `f-${n}`, type: 'file', title: 'only.txt', contentId: `f-${n}@1` },
      { key: `p-${n}`, type: 'post', title: 'Notice', text: post },
    ]);
    await owner.upload(`f-${n}@1`, content);
    await vi.waitFor(
      async () =>
        expect(
          await prisma.representation.count({ where: { hash } }),
        ).toBeGreaterThan(0),
      WAIT,
    );
    await vi.waitFor(async () => expect(await title(hash)).toBe(1), WAIT);
    expect(await prisma.text.count({ where: { hash: sha256(post) } })).toBe(1);

    await prisma.connection.delete({ where: { id: owner.connectionId } });
    // the grace is over for what it held
    await age(hash);
    await prisma.text.updateMany({
      where: { hash: sha256(post) },
      data: { createdAt: ago(3 * DAY) },
    });
    const relay = relayed(hash);

    const swept = await gc();

    expect(swept).toMatchObject({ refs: 1, texts: 1, hashes: 1 });
    expect(swept!.items).toBeGreaterThanOrEqual(2);
    expect(
      await prisma.item.count({ where: { key: { in: [`f-${n}`, `p-${n}`] } } }),
    ).toBe(0);
    expect(await prisma.contentRef.count({ where: { hash } })).toBe(0);
    expect(await prisma.text.count({ where: { hash: sha256(post) } })).toBe(0);
    await relay;
    await gone(hash);
    expect(await prisma.representation.count({ where: { hash } })).toBe(0);
    await vi.waitFor(async () => expect(await title(hash)).toBe(0), WAIT);
  });

  it("leaves the links of a connector that doesn't confirm to its connections", async () => {
    const quiet = await sourceOf(app, {
      connector: 'lifecycle-quiet',
      owner: { type: 'group', id: 'all' },
    });
    await prisma.connector.update({
      where: { id: 'lifecycle-quiet' },
      data: { confirms: false },
    });
    const key = `kept-${++n}`;
    await quiet.send([{ key, type: 'file', title: 'kept.txt' }]);
    await prisma.link.updateMany({
      where: { connectionId: quiet.connectionId },
      data: { confirmedAt: ago(90 * DAY) },
    });

    await gc();

    expect(
      await prisma.link.count({ where: { connectionId: quiet.connectionId } }),
    ).toBe(1);
  });

  it('closes the links and the sets no full list confirmed for the insurance, and leaves a confirmed one', async () => {
    const stale = await upload('stale.txt', 'lifecycle: stale');
    const fresh = await upload('fresh.txt', 'lifecycle: fresh');
    await prisma.link.updateMany({
      where: { connectionId: source.connectionId, item: { key: stale.key } },
      data: { confirmedAt: ago(31 * DAY) },
    });
    const set = (key: string) =>
      prisma.itemSet.create({
        data: { space: connector, key: `${key}-${++n}` },
      });
    const [old, current, orphan] = [
      await set('old'),
      await set('current'),
      await set('orphan'),
    ];
    await prisma.connectionSet.createMany({
      data: [
        {
          connectionId: source.connectionId,
          scope: `old-${n}`,
          setId: old.id,
          confirmedAt: ago(31 * DAY),
        },
        {
          connectionId: source.connectionId,
          scope: `current-${n}`,
          setId: current.id,
          confirmedAt: ago(DAY),
        },
      ],
    });
    await prisma.itemSet.update({
      where: { id: orphan.id },
      data: { createdAt: ago(3 * DAY) },
    });

    const swept = await gc();

    expect(swept!.links).toBeGreaterThanOrEqual(1);
    const linked = (key: string) =>
      prisma.link.count({
        where: { connectionId: source.connectionId, item: { key } },
      });
    expect(await linked(stale.key)).toBe(0);
    expect(await linked(fresh.key)).toBe(1);
    // the link went, so the item with it, but the ref waits out its grace
    expect(await prisma.item.count({ where: { key: stale.key } })).toBe(0);
    expect(await prisma.contentRef.count({ where: { hash: stale.hash } })).toBe(
      1,
    );
    const setIds = async () =>
      (
        await prisma.itemSet.findMany({
          where: { id: { in: [old.id, current.id, orphan.id] } },
        })
      ).map(({ id }) => id);
    // the old set's connection went with the insurance, and the set, which no
    // connection has now, is for the next pass past its grace; the orphan has
    // none and is old, so it goes; the one in use stays
    expect(await setIds()).toEqual(expect.arrayContaining([current.id]));
    expect(await setIds()).not.toContain(orphan.id);
    expect(
      await prisma.connectionSet.count({
        where: { connectionId: source.connectionId, scope: `old-${n}` },
      }),
    ).toBe(0);
  });

  it('keeps the bytes of a ref seen within the grace, and of one a download holds the lease of', async () => {
    const recent = await upload('recent.txt', 'lifecycle: recent');
    const leased = await upload('leased.txt', 'lifecycle: leased');
    for (const { key } of [recent, leased]) await unlink(key);
    await age(leased.hash);
    await prisma.contentRef.updateMany({
      where: { hash: leased.hash },
      data: { leaseUntil: new Date(Date.now() + HOUR) },
    });

    await gc();

    for (const { hash } of [recent, leased]) {
      expect(await prisma.contentRef.count({ where: { hash } })).toBe(1);
      expect(await hasBytes(hash)).toBe(true);
    }
  });

  it('keeps the bytes of a member of an archive that is still held, though its own ref went, and takes them with the archive', async () => {
    const member = 'lifecycle: a member held by its archive';
    const raw = 'lifecycle: a member no processor reads';
    const archive = JSON.stringify({ 'in/m.txt': member, 'in/raw.dat': raw });
    const zip = await upload('held.bundle', archive);
    const [m, r] = [sha256(member), sha256(raw)];
    const loose = await upload('loose.txt', member);
    await vi.waitFor(
      async () =>
        expect(await prisma.member.count({ where: { hash: zip.hash } })).toBe(
          2,
        ),
      WAIT,
    );
    // the member's own ref is let go of, its archive is held
    await unlink(loose.key);
    await age(m);
    const relay = relayed(m);

    await gc();

    await relay;
    expect(await prisma.contentRef.count({ where: { hash: m } })).toBe(0);
    expect(await hasBytes(m)).toBe(true);
    expect(await prisma.unpacking.count({ where: { hash: zip.hash } })).toBe(1);

    // the archive's last link goes: the member with no text of its own too
    await unlink(zip.key);
    await age(zip.hash);
    await gc();

    await gone(zip.hash);
    await gone(m);
    await gone(r);
    expect(await prisma.unpacking.count({ where: { hash: zip.hash } })).toBe(0);
    expect(await prisma.member.count({ where: { hash: zip.hash } })).toBe(0);
  });
});
