import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import { BlobStore } from '../../storage/contracts.js';
import { catalogConfig, catalogSettings } from '../catalog.config.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';
import { FakeDerived, InMemoryLifecycleStore } from './lifecycle.fakes.js';
import { Lifecycle } from './lifecycle.js';
import { DerivedContent } from './lifecycle.ports.js';

const NOW = new Date('2026-12-31T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const old = new Date(NOW.getTime() - 48 * HOUR);
const recent = new Date(NOW.getTime() - HOUR);

async function setup(env: Record<string, string> = { GC_ENABLED: 'true' }) {
  const store = new InMemoryLifecycleStore();
  const derived = new FakeDerived(store);
  const blobs = new InMemoryBlobs({ maxBytes: 100 });
  const module = await Test.createTestingModule({
    imports: [
      ClsModule.forRoot({
        plugins: [
          new ClsPluginTransactional({
            adapter: new NoOpTransactionalAdapter({
              tx: {},
              disableWarning: true,
            }),
          }),
        ],
      }),
    ],
    providers: [
      Lifecycle,
      { provide: LifecycleStore, useValue: store },
      { provide: DerivedContent, useValue: derived },
      { provide: BlobStore, useValue: blobs },
      { provide: catalogConfig.KEY, useValue: catalogSettings.parse(env) },
    ],
  }).compile();
  await module.init();
  return { store, derived, blobs, lifecycle: module.get(Lifecycle) };
}

const keep = (blobs: InMemoryBlobs, ...texts: string[]) =>
  texts.map((text) => {
    blobs.stored.set(sha256(text), Buffer.from(text));
    return sha256(text);
  });

describe('Lifecycle', () => {
  it('does nothing while it is off', async () => {
    const { store, blobs, lifecycle } = await setup({});
    const [hash] = keep(blobs, 'a');
    store.refs.push({ hash, linked: false, lastSeenAt: old });

    expect(await lifecycle.run(NOW)).toBeNull();
    expect(store.refs).toHaveLength(1);
    expect(store.seenBy).toEqual({});
  });

  it('closes links by the insurance, sets and the rest by the grace', async () => {
    const { store, lifecycle } = await setup({
      GC_ENABLED: 'true',
      INSURANCE_DAYS: '30',
      GC_GRACE_HOURS: '24',
    });
    store.closed = { links: 3, sets: 1 };

    expect(await lifecycle.run(NOW)).toMatchObject({ links: 3, sets: 1 });
    expect(store.seenBy).toEqual({
      insurance: new Date('2026-12-01T12:00:00Z'),
      grace: new Date('2026-12-30T12:00:00Z'),
    });
  });

  it('lets go of bytes no ref holds any more, with what was made of them', async () => {
    const { store, derived, blobs, lifecycle } = await setup();
    const [hash] = keep(blobs, 'gone');
    store.refs.push({ hash, linked: false, lastSeenAt: old });
    store.derived.add(hash);

    const swept = await lifecycle.run(NOW);

    expect(swept).toMatchObject({ refs: 1, hashes: 1 });
    expect(derived.dropped).toEqual([hash]);
    expect(store.announced).toEqual([hash]);
    expect(blobs.stored.has(hash)).toBe(false);
  });

  it('keeps what a ref seen within the grace holds, though no link names it', async () => {
    const { store, derived, blobs, lifecycle } = await setup();
    const [hash] = keep(blobs, 'had');
    store.refs.push({ hash, linked: false, lastSeenAt: recent });
    store.derived.add(hash);

    // a run that answered `have` about it a moment ago
    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 0, hashes: 0 });
    expect(derived.dropped).toEqual([]);
    expect(blobs.stored.has(hash)).toBe(true);
  });

  it('keeps a ref a download holds the lease of', async () => {
    const { store, lifecycle } = await setup();
    store.refs.push({
      hash: null,
      linked: false,
      lastSeenAt: old,
      leaseUntil: new Date(NOW.getTime() + HOUR),
    });

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 0 });
    expect(store.refs).toHaveLength(1);
  });

  it("keeps the bytes of a link's ref, and of another ref that holds the same", async () => {
    const { store, blobs, lifecycle } = await setup();
    const [hash] = keep(blobs, 'shared');
    store.refs.push(
      { hash, linked: false, lastSeenAt: old },
      { hash, linked: true, lastSeenAt: old },
    );
    store.derived.add(hash);

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 1, hashes: 0 });
    expect(blobs.stored.has(hash)).toBe(true);
  });

  it("counts an archive's members: kept with a held archive, gone with a dropped one", async () => {
    const { store, blobs, derived, lifecycle } = await setup();
    const [zip, member, other] = keep(blobs, 'zip', 'member', 'other-zip');
    const [otherMember] = keep(blobs, 'other-member');
    store.refs.push({ hash: zip, linked: true, lastSeenAt: old });
    store.derived.add(zip).add(member).add(other).add(otherMember);
    store.members.push(
      { root: zip, content: member },
      { root: other, content: otherMember },
    );

    const swept = await lifecycle.run(NOW);

    expect(swept).toMatchObject({ hashes: 2 });
    expect(new Set(derived.dropped)).toEqual(new Set([other, otherMember]));
    expect(blobs.stored.has(member)).toBe(true);
    expect(blobs.stored.has(zip)).toBe(true);
    expect(blobs.stored.has(otherMember)).toBe(false);
  });

  it('takes the orphans a pass that failed left, with no ref of them left', async () => {
    const { store, blobs, lifecycle } = await setup();
    const [hash] = keep(blobs, 'orphan');
    store.derived.add(hash);

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 0, hashes: 1 });
    expect(blobs.stored.has(hash)).toBe(false);
  });

  it('leaves what a run took hold of between the look and the delete', async () => {
    const { store, blobs, lifecycle } = await setup();
    const [hash] = keep(blobs, 'late');
    store.derived.add(hash);
    // a run's ref takes hold as the lifecycle reads its orphans
    const orphans = store.orphans.bind(store);
    store.orphans = async (after, limit) => {
      const found = await orphans(after, limit);
      store.refs.push({ hash, linked: true, lastSeenAt: NOW });
      return found;
    };

    expect(await lifecycle.run(NOW)).toMatchObject({ hashes: 0 });
    expect(blobs.stored.has(hash)).toBe(true);
  });

  it('reads more than a page of orphans', async () => {
    const { store, blobs, lifecycle } = await setup();
    for (let i = 0; i < 1200; i++) store.derived.add(sha256(`h${i}`));
    for (const hash of store.derived)
      blobs.stored.set(hash as never, Buffer.alloc(0));

    expect(await lifecycle.run(NOW)).toMatchObject({ hashes: 1200 });
    expect(blobs.stored.size).toBe(0);
  });
});
