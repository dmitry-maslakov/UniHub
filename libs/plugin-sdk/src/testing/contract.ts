import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectsSource } from '../connector.js';
import { describe as describeConnector } from '../decorators.js';
import { FakeHub, type Trust } from './fake-hub.js';
import { twoUsers, type ViewerConnection } from './two-users.js';

// The suite every connector runs on a fixture of its source (plan step 12):
// a run sends the bytes of what it names, a second run changes nothing, a
// source that fails takes nothing away and names nothing it did not confirm,
// a thing gone from a whole list is closed, and two people with different
// access see each their own (two-users.ts).

export interface SourceFixture {
  // the connection of a person at the source
  a: ViewerConnection;
  // a second person, with other access: runs twoUsers()
  b?: ViewerConnection;
  onlyA?: string[];
  onlyB?: string[];
  // the source stops answering, and answers again
  break(): void;
  restore(): void;
  // takes a thing out of the source, its list staying whole, and answers
  // its key
  remove?(): string;
  // the source as at first, before each case
  reset?(): void;
}

export function connectorContract(
  name: string,
  connector: () => ConnectsSource,
  fixture: SourceFixture,
) {
  const manifest = describeConnector(connector());

  function hubOf(trust: Trust = 'trusted') {
    const hub = new FakeHub()
      .connector(manifest.connector, { trust, topType: manifest.topType })
      .user('a');
    const id = hub.connect({
      connector: manifest.connector,
      owner: { user: 'a' },
      ...fixture.a,
    });
    return { hub, id, sync: () => hub.sync(connector(), id) };
  }

  describe(`${name} keeps the connector contract`, () => {
    beforeEach(() => fixture.reset?.());
    afterEach(() => fixture.restore());

    it.each(['trusted', 'personal'] as const)(
      'sends the bytes of every content it names (%s)',
      async (trust) => {
        const { hub, sync } = hubOf(trust);
        await sync();
        const view = hub.view('a');
        expect(view.length, 'the fixture shows something').toBeGreaterThan(0);
        for (const thing of view.filter((t) => t.contentId))
          expect(thing.hash, `bytes of ${thing.key}`).toBeDefined();
      },
    );

    it('changes nothing on a second run, and sends no bytes again', async () => {
      const { hub, sync } = hubOf();
      await sync();
      const before = hub.view('a');
      const second = await sync();
      expect(hub.view('a')).toEqual(before);
      expect(second.blobs).toEqual([]);
      expect(second.status).toBe('succeeded');
    });

    it('keeps what it saw when the source fails, and names nothing it could not confirm', async () => {
      const { hub, sync } = hubOf();
      await sync();
      const before = hub.view('a').map((t) => t.key);
      fixture.break();
      const broken = await sync();
      expect(hub.view('a').map((t) => t.key)).toEqual(before);
      expect(
        broken.items.filter((i) => i.contentId).map((i) => i.key),
        'content ids named while the source was away',
      ).toEqual([]);
      expect(broken.setsUsed, 'sets named while the source was away').toEqual(
        [],
      );
    });

    if (fixture.remove)
      it('closes what the source no longer lists', async () => {
        const { hub, sync } = hubOf();
        await sync();
        const before = hub.view('a');
        const gone = fixture.remove!();
        expect(before.map((t) => t.key)).toContain(gone);
        await sync();
        const after = hub.view('a').map((t) => t.key);
        expect(after).not.toContain(gone);
        const under = (t: { parent?: string }): boolean => {
          if (!t.parent) return false;
          if (t.parent === gone) return true;
          const parent = before.find((p) => p.key === t.parent);
          return !!parent && under(parent);
        };
        expect(after).toEqual(
          before.filter((t) => t.key !== gone && !under(t)).map((t) => t.key),
        );
      });

    if (fixture.b) {
      const b = fixture.b;
      it('shows two people each their own', () =>
        twoUsers({
          connector,
          a: fixture.a,
          b,
          onlyA: fixture.onlyA,
          onlyB: fixture.onlyB,
        }));
    }
  });
}
