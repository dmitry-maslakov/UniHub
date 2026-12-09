import { expect } from 'vitest';
import type { Json } from '@app/kernel';
import type { ConnectsSource } from '../connector.js';
import { describe as describeConnector } from '../decorators.js';
import { FakeHub } from './fake-hub.js';

// The two-users kit (connectors-v3.md, section 7a): rights are only as right
// as a trusted connector, so every connector runs this against a fixture of
// its source where two people see different things. Each runs alone, then
// both share one hub in either order. Whatever the other did, a person must
// see the same things with the same bytes as alone: B never reaches what is
// closed to it through A's links or A's content ids. On top of that, an
// attachment is never listed without what it is attached to, and content
// that differs by viewer differs by key.

export interface ViewerConnection {
  kind?: string;
  settings?: Record<string, Json>;
  secrets?: Record<string, string>;
}

export interface TwoUsersOptions {
  // a connector instance over the fixture's source, fresh or not
  connector: () => ConnectsSource;
  a: ViewerConnection;
  b: ViewerConnection;
  // keys only A's access reaches at the source, which B must never see;
  // and the other way round
  onlyA?: string[];
  onlyB?: string[];
}

type Who = 'a' | 'b';

interface Seen {
  key: string;
  contentId?: string;
  hash?: string;
}

export async function twoUsers(options: TwoUsersOptions) {
  const manifest = describeConnector(options.connector());
  const name = manifest.connector;

  async function hubAfter(order: Who[]) {
    const hub = new FakeHub()
      .connector(name, { trust: 'trusted', topType: manifest.topType })
      .user('a')
      .user('b');
    const ids = {
      a: hub.connect({ connector: name, owner: { user: 'a' }, ...options.a }),
      b: hub.connect({ connector: name, owner: { user: 'b' }, ...options.b }),
    };
    for (const who of order) await hub.sync(options.connector(), ids[who]);
    return { hub, ids };
  }

  const seen = (hub: FakeHub, who: Who): Seen[] =>
    hub.view(who).map(({ key, contentId, hash }) => ({
      key,
      ...(contentId && { contentId }),
      ...(hash && { hash }),
    }));

  function wellFormed(hub: FakeHub, who: Who, when: string) {
    const view = hub.view(who);
    const keys = new Set(view.map((t) => t.key));
    for (const thing of view)
      if (thing.parent)
        expect(
          keys.has(thing.parent),
          `${when}: ${who} sees ${thing.key} without ${thing.parent}`,
        ).toBe(true);
  }

  const alone = {
    a: seen((await hubAfter(['a'])).hub, 'a'),
    b: seen((await hubAfter(['b'])).hub, 'b'),
  };
  const aloneKeys = (who: Who) => new Set(alone[who].map((t) => t.key));
  for (const key of options.onlyA ?? []) {
    expect(aloneKeys('a').has(key), `a sees ${key}`).toBe(true);
    expect(aloneKeys('b').has(key), `b sees ${key}, which is a's alone`).toBe(
      false,
    );
  }
  for (const key of options.onlyB ?? []) {
    expect(aloneKeys('b').has(key), `b sees ${key}`).toBe(true);
    expect(aloneKeys('a').has(key), `a sees ${key}, which is b's alone`).toBe(
      false,
    );
  }

  for (const order of [
    ['a', 'b'],
    ['b', 'a'],
    ['a', 'b', 'a', 'b'],
  ] as Who[][]) {
    const when = `after ${order.join(', ')}`;
    const { hub, ids } = await hubAfter(order);
    for (const who of ['a', 'b'] as Who[]) {
      expect(seen(hub, who), `${when}: ${who} sees as alone`).toEqual(
        alone[who],
      );
      wellFormed(hub, who, when);
    }
    // the same key, seen by both, names the same content
    const ofB = new Map(hub.links(ids.b).map((l) => [l.key, l.contentId]));
    for (const link of hub.links(ids.a))
      if (ofB.has(link.key) && link.contentId && ofB.get(link.key))
        expect(
          ofB.get(link.key),
          `${when}: ${link.key} names other content for each viewer`,
        ).toBe(link.contentId);
  }
}
