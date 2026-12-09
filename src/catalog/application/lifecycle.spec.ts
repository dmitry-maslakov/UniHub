import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { sha256 } from '../../../test/sha256.js';
import { catalogConfig, catalogSettings } from '../catalog.config.js';
import { LifecycleStore } from '../domain/lifecycle/lifecycle.store.js';
import { InMemoryLifecycleStore } from './lifecycle.fakes.js';
import { Lifecycle } from './lifecycle.js';

const NOW = new Date('2026-12-31T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const old = new Date(NOW.getTime() - 48 * HOUR);
const recent = new Date(NOW.getTime() - HOUR);

async function setup(env: Record<string, string> = { GC_ENABLED: 'true' }) {
  const store = new InMemoryLifecycleStore();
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
      { provide: catalogConfig.KEY, useValue: catalogSettings.parse(env) },
    ],
  }).compile();
  await module.init();
  return { store, lifecycle: module.get(Lifecycle) };
}

describe('Lifecycle', () => {
  it('does nothing while it is off', async () => {
    const { store, lifecycle } = await setup({});
    store.refs.push({ hash: sha256('a'), linked: false, lastSeenAt: old });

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

  it('announces the bytes of a ref no link names, and deletes nothing itself', async () => {
    const { store, lifecycle } = await setup();
    const hash = sha256('gone');
    store.refs.push({ hash, linked: false, lastSeenAt: old });

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 1, hashes: 1 });
    expect(store.announced).toEqual([hash]);
  });

  it('announces what is let go of beyond one page, each hash once', async () => {
    const { store, lifecycle } = await setup();
    const hashes = Array.from({ length: 1200 }, (_, i) => sha256(`h${i}`));
    for (const hash of [...hashes, hashes[0]])
      store.refs.push({ hash, linked: false, lastSeenAt: old });

    expect(await lifecycle.run(NOW)).toMatchObject({ hashes: 1200 });
    expect(new Set(store.announced)).toEqual(new Set(hashes));
    expect(store.announced).toHaveLength(1200);
  });

  it('announces nothing for a ref seen within the grace', async () => {
    const { store, lifecycle } = await setup();
    store.refs.push({
      hash: sha256('had'),
      linked: false,
      lastSeenAt: recent,
    });

    // a run that answered `have` about it a moment ago
    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 0, hashes: 0 });
    expect(store.announced).toEqual([]);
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

  it("announces nothing for bytes another ref holds, a link's or one in its grace", async () => {
    const { store, lifecycle } = await setup();
    const hash = sha256('shared');
    store.refs.push(
      { hash, linked: false, lastSeenAt: old },
      { hash, linked: true, lastSeenAt: old },
    );

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 1, hashes: 0 });
    expect(store.announced).toEqual([]);
  });

  it('leaves a ref with no bytes yet out of what it announces', async () => {
    const { store, lifecycle } = await setup();
    store.refs.push({ hash: null, linked: false, lastSeenAt: old });

    expect(await lifecycle.run(NOW)).toMatchObject({ refs: 0, hashes: 0 });
  });
});
